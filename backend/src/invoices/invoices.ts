import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, GoneException, Headers, HttpCode, Injectable, NotFoundException, Param, ParseUUIDPipe, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AuthGuard, CurrentMerchant, Merchant } from '../auth/auth';
import { config } from '../config';
import { Db } from '../db';
import { InvoiceEvents } from '../events';
import { calculateFee } from '../lib/money';
import { parse } from '../lib/validate';
import { buildPaymentXdr, isAccount, passphrase, paymentInstructions } from '../stellar';

const Create = z.object({
  amount_usdc: z.string().regex(/^\d{1,7}(\.\d{1,7})?$/, 'decimal string, max 7 places').refine((a) => Number(a) > 0 && Number(a) <= 1_000_000, 'must be > 0 and <= 1,000,000'),
  description: z.string().trim().max(500).default(''),
  expires_in_minutes: z.number().int().min(5).max(10080).default(60),
});
const List = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().optional(),
  status: z.enum(['pending', 'paid', 'expired', 'cancelled']).optional(),
});

const INVOICE_COLS = `id, description, amount_usdc, fee_usdc, gross_usdc, net_usdc, ref::text AS ref, status, expires_at, paid_at, tx_hash, created_at`;
/** Transfers that count toward the invoice. `late` (after paid/cancelled) does not. Expects the invoices table or alias in scope. */
const received = (t: string) => `(SELECT COALESCE(SUM(p.amount_usdc), 0) FROM payment_events p WHERE p.invoice_id = ${t}.id AND p.outcome IN ('underpaid','paid'))::numeric(18,7)`;
const RECEIVED_COLS = (t: string) => `${received(t)} AS received_usdc, GREATEST(${t}.gross_usdc - ${received(t)}, 0)::numeric(18,7) AS remaining_usdc`;

@Controller('invoices')
@UseGuards(AuthGuard)
export class InvoicesController {
  constructor(private db: Db) {}

  @Post()
  async create(@CurrentMerchant() m: Merchant, @Body() body: unknown, @Headers('idempotency-key') key?: string) {
    const b = parse(Create, body);
    if (key !== undefined && !/^[\x21-\x7e]{1,200}$/.test(key)) throw new BadRequestException('Idempotency-Key must be 1-200 printable characters');
    const rates = await this.db.one('SELECT fee_bps, fee_fixed_usdc::text AS fixed FROM merchants WHERE id = $1', [m.id]);
    const f = calculateFee(b.amount_usdc, rates.fee_bps, rates.fixed);
    let inv = await this.db.one(
      `INSERT INTO invoices (merchant_id, description, amount_usdc, fee_usdc, gross_usdc, net_usdc, expires_at, idempotency_key)
       VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(mins => $7), $8)
       ON CONFLICT (merchant_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING ${INVOICE_COLS}`,
      [m.id, b.description, f.amount, f.fee, f.gross, f.net, b.expires_in_minutes, key ?? null]);
    if (!inv) {
      inv = await this.db.one(`SELECT ${INVOICE_COLS} FROM invoices WHERE merchant_id = $1 AND idempotency_key = $2`, [m.id, key]);
      if (inv.amount_usdc !== f.amount || inv.description !== b.description) throw new ConflictException('Idempotency-Key was already used for a different invoice');
    }
    return { ...inv, payment_url: `${config().PAY_URL}/pay/${inv.id}` };
  }

  @Get()
  async list(@CurrentMerchant() m: Merchant, @Query() q: unknown) {
    const b = parse(List, q);
    let after: [string, string] | null = null;
    if (b.cursor) {
      const parts = Buffer.from(b.cursor, 'base64url').toString().split('|');
      if (parts.length !== 2 || !/^[0-9a-f-]{36}$/.test(parts[1])) throw new BadRequestException('bad cursor');
      after = parts as [string, string];
    }
    const rows = await this.db.query(
      `SELECT ${INVOICE_COLS}, created_at::text AS _ts FROM invoices
       WHERE merchant_id = $1 AND ($2::text IS NULL OR status = $2)
         AND ($3::timestamptz IS NULL OR (created_at, id) < ($3::timestamptz, $4::uuid))
       ORDER BY created_at DESC, id DESC LIMIT $5`,
      [m.id, b.status ?? null, after?.[0] ?? null, after?.[1] ?? null, b.limit]);
    const last = rows[rows.length - 1];
    return {
      data: rows.map(({ _ts, ...r }) => r),
      next_cursor: rows.length === b.limit ? Buffer.from(`${last._ts}|${last.id}`).toString('base64url') : null,
    };
  }

  @Get(':id')
  async get(@CurrentMerchant() m: Merchant, @Param('id', ParseUUIDPipe) id: string) {
    const inv = await this.db.one(`SELECT ${INVOICE_COLS}, ${RECEIVED_COLS('invoices')} FROM invoices WHERE id = $1 AND merchant_id = $2`, [id, m.id]);
    if (!inv) throw new NotFoundException();
    const payments = await this.db.query('SELECT payer_address, amount_usdc, stellar_tx_hash, outcome, created_at FROM payment_events WHERE invoice_id = $1 ORDER BY id', [id]);
    return { ...inv, payments, payment_url: `${config().PAY_URL}/pay/${inv.id}` };
  }

  @Post(':id/cancel') @HttpCode(200)
  async cancel(@CurrentMerchant() m: Merchant, @Param('id', ParseUUIDPipe) id: string) {
    return this.db.tx(async (c) => {
      // Same row lock the reconciler takes, so a payment can't land between the check and the update.
      const { rows: [cur] } = await c.query('SELECT status FROM invoices WHERE id = $1 AND merchant_id = $2 FOR UPDATE', [id, m.id]);
      if (!cur) throw new NotFoundException();
      if (cur.status !== 'pending') throw new BadRequestException('only pending invoices can be cancelled');
      const { rowCount } = await c.query('SELECT 1 FROM payment_events WHERE invoice_id = $1 LIMIT 1', [id]);
      if (rowCount) throw new BadRequestException('this invoice is partly paid, so it cannot be cancelled');
      const { rows: [inv] } = await c.query(`UPDATE invoices SET status = 'cancelled' WHERE id = $1 RETURNING ${INVOICE_COLS}`, [id]);
      await c.query(`SELECT pg_notify('invoice_events', json_build_object('invoice_id', $1::text, 'status', 'cancelled')::text)`, [id]);
      return inv;
    });
  }
}

/** Unauthenticated: what the hosted checkout needs. No merchant PII beyond display name. */
@Controller('public/invoices')
export class CheckoutController {
  constructor(private db: Db, private events: InvoiceEvents) {}

  private async load(id: string) {
    const inv = await this.db.one(
      `SELECT i.id, i.description, i.amount_usdc, i.fee_usdc, i.gross_usdc, i.ref::text AS ref, i.status, i.expires_at, i.paid_at, i.tx_hash, ${RECEIVED_COLS('i')}, m.name AS merchant_name
       FROM invoices i JOIN merchants m ON m.id = i.merchant_id WHERE i.id = $1`, [id]);
    if (!inv) throw new NotFoundException();
    return inv;
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    const { ref, ...inv } = await this.load(id);
    return { ...inv, network: config().STELLAR_NETWORK, network_passphrase: passphrase(), pay: paymentInstructions(ref, inv.remaining_usdc) };
  }

  /** Unsigned XDR for browser wallets (Freighter). The payer signs locally; we never see a key. */
  @Get(':id/prepare-tx') @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async prepare(@Param('id', ParseUUIDPipe) id: string, @Query('payer') payer: string) {
    if (!payer || !isAccount(payer)) throw new BadRequestException('payer must be a G... Stellar public key');
    // shortcut: static env blocklist stands in for TRM/Chainalysis screening; wire a real provider before mainnet.
    if (config().BLOCKED_ADDRESSES.split(',').map((s) => s.trim()).includes(payer)) throw new ForbiddenException('payer address blocked by compliance screening');
    const inv = await this.load(id);
    if (inv.status !== 'pending') throw new GoneException(`invoice is ${inv.status}`);
    if (new Date(inv.expires_at) < new Date()) throw new GoneException('invoice is expired');
    return buildPaymentXdr(payer, inv.ref, inv.remaining_usdc);
  }

  /** SSE: pushes status changes. NOTIFY gives low latency; the 15s heartbeat re-reads the DB so a missed NOTIFY can't strand a payer. */
  @Get(':id/events')
  async stream(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request, @Res() res: Response) {
    const inv = await this.load(id);
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    let last = '';
    const send = (s: { status: string; tx_hash: string | null; received_usdc: string }) => {
      const data = JSON.stringify({ status: s.status, tx_hash: s.tx_hash, received_usdc: s.received_usdc });
      if (data !== last) res.write(`data: ${data}\n\n`);
      last = data;
    };
    send(inv);
    // The notification only says "changed": always send what the database says now.
    const refresh = async () => {
      const cur = await this.load(id).catch(() => undefined);
      if (cur) send(cur);
    };
    this.events.on(id, refresh);
    void refresh(); // anything committed between the first read and the subscription
    const beat = setInterval(() => { res.write(': ping\n\n'); void refresh(); }, 15_000);
    req.on('close', () => { clearInterval(beat); this.events.off(id, refresh); });
  }
}

@Injectable()
export class ExpiryJob {
  constructor(private db: Db) {}
  @Cron('*/1 * * * *')
  async expire() {
    await this.db.query(
      `WITH e AS (UPDATE invoices SET status = 'expired' WHERE status = 'pending' AND expires_at < now() RETURNING id)
       SELECT pg_notify('invoice_events', json_build_object('invoice_id', id, 'status', 'expired')::text) FROM e`);
  }
}
