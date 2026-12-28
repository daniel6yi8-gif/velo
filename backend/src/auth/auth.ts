import { BadRequestException, Body, CanActivate, ConflictException, Controller, createParamDecorator, Delete, ExecutionContext, ForbiddenException, Get, HttpCode, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Res, ServiceUnavailableException, UnauthorizedException, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import bcrypt from 'bcrypt';
import type { Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { config } from '../config';
import { Db } from '../db';
import { Mailer } from '../email';
import { randomToken, sha256 } from '../lib/crypto';
import { parse } from '../lib/validate';
import { assertPayoutAddress, isAccount } from '../stellar';

export const COOKIE = 'velo_session';
export type Merchant = { id: string; email: string; name: string; tier: string; stellar_address: string | null };
const MERCHANT_COLS = 'id, email, name, tier, stellar_address, fee_bps, fee_fixed_usdc';

/** Accepts the httpOnly session cookie (dashboard) or `Authorization: Bearer sk_...` (server-to-server). */
@Injectable()
export class AuthGuard implements CanActivate {
  protected sessionOnly = false;
  constructor(protected db: Db) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<Request & { merchant?: Merchant }>();
    const bearer = req.headers.authorization?.match(/^Bearer (sk_(?:live|test)_\S+)$/)?.[1];
    let m: Merchant | undefined;
    if (bearer && this.sessionOnly) throw new ForbiddenException('not available to API keys; use the dashboard');
    if (bearer) {
      m = await this.db.one(
        `WITH k AS (UPDATE api_keys SET last_used_at = now() WHERE key_hash = $1 AND revoked_at IS NULL RETURNING merchant_id)
         SELECT ${MERCHANT_COLS} FROM merchants WHERE id = (SELECT merchant_id FROM k) AND status = 'active'`, [sha256(bearer)]);
    } else if (req.cookies?.[COOKIE]) {
      try {
        const { sub, v } = jwt.verify(req.cookies[COOKIE], config().JWT_SECRET, { algorithms: ['HS256'] }) as { sub: string; v?: number };
        m = await this.db.one(`SELECT ${MERCHANT_COLS} FROM merchants WHERE id = $1 AND token_version = $2 AND status = 'active'`, [sub, v ?? 0]);
      } catch (e) {
        if (!(e instanceof jwt.JsonWebTokenError)) throw e; // a database outage must not look like a logout
      }
    }
    if (!m) throw new UnauthorizedException();
    req.merchant = m;
    return true;
  }
}

/** Account control (payout address, keys, password). A leaked API key must not be able to redirect payouts. */
@Injectable()
export class SessionGuard extends AuthGuard {
  protected sessionOnly = true;
  constructor(db: Db) { super(db); }
}

export const CurrentMerchant = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().merchant as Merchant);

const email = z.string().trim().toLowerCase().email().max(254);
// bcrypt ignores everything past 72 bytes, so refuse it rather than silently truncate.
const password = z.string().min(12, 'must be at least 12 characters').refine((p) => Buffer.byteLength(p) <= 72, 'must be at most 72 bytes');
const Credentials = z.object({ email, password });
const Login = z.object({ email, password: z.string().min(1).max(200) });
const Forgot = z.object({ email });
const Reset = z.object({ token: z.string().min(1).max(200), password });
const ChangePassword = z.object({ current_password: z.string().min(1).max(200), new_password: password });
const Register = Credentials.extend({ name: z.string().trim().min(1).max(120) });
const UpdateMe = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  stellar_address: z.string().trim().refine(isAccount, 'must be a G... Stellar public key').nullable().optional(),
  current_password: z.string().max(200).optional(),
});
const NewKey = z.object({ name: z.string().trim().min(1).max(80) });

function setSession(res: Response, merchantId: string, version: number) {
  const c = config();
  // shortcut: single 8h token, no refresh rotation; add refresh tokens if sessions need to outlive a workday.
  const token = jwt.sign({ sub: merchantId, v: version }, c.JWT_SECRET, { algorithm: 'HS256', expiresIn: '8h' });
  res.cookie(COOKIE, token, { httpOnly: true, secure: c.NODE_ENV === 'production', sameSite: 'lax', maxAge: 8 * 3600_000, path: '/', domain: c.COOKIE_DOMAIN });
}

@Controller()
export class AuthController {
  private log = new Logger('Auth');
  constructor(private db: Db, private mailer: Mailer) {}

  private async checkPassword(id: string, given: string | undefined) {
    const row = await this.db.one('SELECT password_hash FROM merchants WHERE id = $1', [id]);
    if (!given || !(await bcrypt.compare(given, row.password_hash))) throw new ForbiddenException('current password is incorrect');
  }

  @Post('auth/register') @Throttle({ default: { ttl: 3600_000, limit: 10 } })
  async register(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const b = parse(Register, body);
    const hash = await bcrypt.hash(b.password, 12);
    const m = await this.db.one<Merchant>(
      `INSERT INTO merchants (email, password_hash, name) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING RETURNING ${MERCHANT_COLS}`, [b.email, hash, b.name]);
    if (!m) throw new ConflictException('email already registered');
    setSession(res, m.id, 0);
    return m;
  }

  @Post('auth/login') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async login(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const b = parse(Login, body);
    const row = await this.db.one(`SELECT ${MERCHANT_COLS}, password_hash, status, token_version FROM merchants WHERE email = $1`, [b.email]);
    // Always run bcrypt so timing doesn't reveal which emails exist.
    const ok = await bcrypt.compare(b.password, row?.password_hash ?? '$2b$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva');
    if (!row || !ok || row.status !== 'active') throw new UnauthorizedException('invalid email or password');
    setSession(res, row.id, row.token_version);
    const { password_hash, status, token_version, ...m } = row;
    return m;
  }

  /** Same answer whether or not the account exists; the email goes out after the response so timing says nothing either. */
  @Post('auth/forgot') @HttpCode(202) @Throttle({ default: { ttl: 3600_000, limit: 5 } })
  forgot(@Body() body: unknown) {
    const b = parse(Forgot, body);
    if (!this.mailer.enabled) throw new ServiceUnavailableException('Password reset by email is not set up yet. Contact support.');
    void this.sendReset(b.email).catch((e) => this.log.error(`password reset email failed: ${(e as Error).message}`));
    return { ok: true };
  }

  private async sendReset(to: string) {
    const token = randomToken('');
    const row = await this.db.one(
      `INSERT INTO password_resets (merchant_id, token_hash, expires_at)
       SELECT id, $2, now() + interval '30 minutes' FROM merchants WHERE email = $1 AND status = 'active'
       ON CONFLICT (merchant_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, created_at = now()
         WHERE password_resets.created_at < now() - interval '1 minute'
       RETURNING merchant_id`, [to, sha256(token)]);
    if (!row) return;
    await this.mailer.send(to, 'Reset your Velo password',
      `Someone asked to reset the password for this Velo account.\n\nChoose a new one here (valid for 30 minutes):\n${config().PAY_URL}/reset?token=${token}\n\nIf this wasn't you, ignore this email. Your password has not changed.`);
  }

  @Post('auth/reset') @HttpCode(200) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async reset(@Body() body: unknown) {
    const b = parse(Reset, body);
    const hash = await bcrypt.hash(b.password, 12);
    const done = await this.db.tx(async (c) => {
      const { rows: [r] } = await c.query('DELETE FROM password_resets WHERE token_hash = $1 AND expires_at > now() RETURNING merchant_id', [sha256(b.token)]);
      if (r) await c.query('UPDATE merchants SET password_hash = $2, token_version = token_version + 1 WHERE id = $1', [r.merchant_id, hash]);
      return Boolean(r);
    });
    if (!done) throw new BadRequestException('This reset link is invalid or has expired. Request a new one.');
    return { ok: true };
  }

  @Post('auth/password') @HttpCode(200) @UseGuards(SessionGuard) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async changePassword(@CurrentMerchant() m: Merchant, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const b = parse(ChangePassword, body);
    await this.checkPassword(m.id, b.current_password);
    const row = await this.db.one('UPDATE merchants SET password_hash = $2, token_version = token_version + 1 WHERE id = $1 RETURNING token_version', [m.id, await bcrypt.hash(b.new_password, 12)]);
    await this.db.query('DELETE FROM password_resets WHERE merchant_id = $1', [m.id]);
    setSession(res, m.id, row.token_version);
    return { ok: true };
  }

  @Post('auth/logout') @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(COOKIE, { path: '/', domain: config().COOKIE_DOMAIN });
  }

  @Get('me') @UseGuards(AuthGuard)
  me(@CurrentMerchant() m: Merchant) {
    return m;
  }

  @Patch('me') @UseGuards(SessionGuard) @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async updateMe(@CurrentMerchant() m: Merchant, @Body() body: unknown) {
    const b = parse(UpdateMe, body);
    if (b.stellar_address !== undefined && b.stellar_address !== m.stellar_address) {
      await this.checkPassword(m.id, b.current_password);
      if (b.stellar_address) await assertPayoutAddress(b.stellar_address);
      this.log.log(`payout address change: merchant ${m.id} ${m.stellar_address} -> ${b.stellar_address}`);
    }
    return this.db.one(
      `UPDATE merchants SET name = COALESCE($2, name), stellar_address = CASE WHEN $3 THEN $4 ELSE stellar_address END WHERE id = $1 RETURNING ${MERCHANT_COLS}`,
      [m.id, b.name ?? null, b.stellar_address !== undefined, b.stellar_address ?? null]);
  }

  @Get('api-keys') @UseGuards(SessionGuard)
  listKeys(@CurrentMerchant() m: Merchant) {
    return this.db.query('SELECT id, prefix, name, last_used_at, created_at FROM api_keys WHERE merchant_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC', [m.id]);
  }

  @Post('api-keys') @UseGuards(SessionGuard)
  async createKey(@CurrentMerchant() m: Merchant, @Body() body: unknown) {
    const { name } = parse(NewKey, body);
    const key = randomToken(config().STELLAR_NETWORK === 'mainnet' ? 'sk_live_' : 'sk_test_');
    const row = await this.db.one('INSERT INTO api_keys (merchant_id, key_hash, prefix, name) VALUES ($1, $2, $3, $4) RETURNING id, prefix, name, created_at',
      [m.id, sha256(key), key.slice(0, 12), name]);
    return { ...row, key }; // plaintext returned exactly once
  }

  @Delete('api-keys/:id') @UseGuards(SessionGuard) @HttpCode(204)
  async revokeKey(@CurrentMerchant() m: Merchant, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.db.one('UPDATE api_keys SET revoked_at = now() WHERE id = $1 AND merchant_id = $2 AND revoked_at IS NULL RETURNING id', [id, m.id]);
    if (!r) throw new NotFoundException();
  }
}

