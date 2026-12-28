import 'reflect-metadata';
import { Keypair } from '@stellar/stellar-sdk';
import bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import { createServer, IncomingMessage, Server } from 'http';
import jwt from 'jsonwebtoken';
import { AddressInfo } from 'net';
import type { NestExpressApplication } from '@nestjs/platform-express';

// Real app + real Postgres (migrated) + a fake Horizon. Needs TEST_DATABASE_URL; CI must not skip it silently.
const url = process.env.TEST_DATABASE_URL;
if (!url && process.env.CI) throw new Error('TEST_DATABASE_URL is required in CI');
const suite = url ? describe : describe.skip;

const treasury = Keypair.random(), issuer = Keypair.random();
const PW = 'correct horse battery';
const line = (balance = '1000.0000000') => ({ asset_code: 'USDC', asset_issuer: issuer.publicKey(), balance, is_authorized: true });

suite('api', () => {
  let app: NestExpressApplication, base: string, db: any, settlement: any, worker: any, mailer: any, fake: Server;
  const accounts = new Map<string, any>();
  let submit: () => { status: number; body: any };
  let submitted = 0;
  const chain = new Map<string, { successful: boolean }>();
  let ledgerClosedAt = new Date();
  const hooks: { headers: IncomingMessage['headers']; body: string }[] = [];
  let hookStatus = 200;

  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : undefined, cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' };
  };
  /** Merchant + session without the full-cost password hash; the auth test goes through /auth/register. */
  const signup = async () => {
    const email = `t-${randomUUID()}@example.com`;
    const { id } = await db.one(`INSERT INTO merchants (email, password_hash, name) VALUES ($1, $2, 'Shop') RETURNING id`, [email, await bcrypt.hash(PW, 4)]);
    return { email, id: id as string, h: { cookie: `velo_session=${jwt.sign({ sub: id, v: 0 }, process.env.JWT_SECRET!)}` } };
  };
  const pay = async (invoiceId: string, amount: string, outcome: string) => {
    await db.query(`INSERT INTO payment_events (paging_token, invoice_id, payer_address, amount_usdc, stellar_tx_hash, outcome) VALUES ($1, $2, 'GPAYER', $3, 'h', $4)`, [randomUUID(), invoiceId, amount, outcome]);
  };
  /** A merchant with one credited 10 USDC invoice, ready to settle. */
  const funded = async () => {
    const m = await signup();
    const inv = (await call('POST', '/invoices', { amount_usdc: '10' }, m.h)).body;
    await db.query(`UPDATE invoices SET status = 'paid' WHERE id = $1`, [inv.id]);
    await db.query(`INSERT INTO ledger_entries (invoice_id, merchant_id, gross_usdc, fee_usdc, net_usdc) VALUES ($1, $2, 10.3, 0.3, 10)`, [inv.id, m.id]);
    const unsettled = async () => (await call('GET', '/settlements', undefined, m.h)).body;
    return { ...m, inv, unsettled };
  };

  beforeAll(async () => {
    fake = createServer((req, res) => {
      let raw = '';
      req.on('data', (d) => (raw += d));
      req.on('end', () => {
        const json = (status: number, b: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(b));
        const [, kind, id] = req.url!.split('?')[0].split('/');
        if (kind === 'hook') { hooks.push({ headers: req.headers, body: raw }); return json(hookStatus, {}); }
        if (kind === 'accounts') return accounts.has(id) ? json(200, accounts.get(id)) : json(404, {});
        if (kind === 'ledgers') return json(200, { _embedded: { records: [{ closed_at: ledgerClosedAt.toISOString() }] } });
        if (kind === 'transactions' && req.method === 'POST') { submitted++; const r = submit(); return json(r.status, r.body); }
        if (kind === 'transactions') return chain.has(id) ? json(200, chain.get(id)) : json(404, {});
        json(404, {});
      });
    }).listen(0);
    const horizon = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;
    Object.assign(process.env, {
      DATABASE_URL: url, JWT_SECRET: 'j'.repeat(32), DATA_ENC_KEY: Buffer.alloc(32, 1).toString('base64'), HORIZON_URL: horizon, STELLAR_NETWORK: 'testnet',
      TREASURY_PUBLIC_KEY: treasury.publicKey(), TREASURY_SECRET: treasury.secret(), USDC_ASSET_ISSUER: issuer.publicKey(), WEBHOOK_ALLOW_PRIVATE: 'true', TRUST_PROXY: '1', PAY_URL: 'https://velo.test/',
    });
    accounts.set(treasury.publicKey(), { sequence: '1', balances: [line()] });
    const { NestFactory } = await import('@nestjs/core');
    const { AppModule } = await import('./app.module');
    const { setup } = await import('./setup');
    app = setup(await NestFactory.create<NestExpressApplication>(AppModule, { forceCloseConnections: true, logger: false }));
    await app.listen(0);
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
    db = app.get((await import('./db')).Db);
    settlement = app.get((await import('./settlement/settlement')).SettlementService);
    worker = app.get((await import('./webhooks/webhooks')).WebhookWorker);
    mailer = app.get((await import('./email')).Mailer);
  }, 30_000);
  beforeEach(() => { submit = () => ({ status: 200, body: { successful: true } }); hookStatus = 200; ledgerClosedAt = new Date(); });
  afterAll(async () => { await app?.close(); fake?.closeAllConnections(); fake?.close(); });

  test('auth: bad input, duplicate, wrong password, no session, tampered session', async () => {
    const email = `t-${randomUUID()}@example.com`;
    const reg = await call('POST', '/auth/register', { email, password: PW, name: 'Shop' });
    expect(reg.status).toBe(201);
    const m = { email, h: { cookie: reg.cookie } };
    expect((await call('POST', '/auth/login', { email, password: PW })).status).toBe(200);
    expect((await call('POST', '/auth/register', { email: 'nope', password: PW, name: 'x' })).status).toBe(400);
    expect((await call('POST', '/auth/register', { email: 'a@example.com', password: 'short', name: 'x' })).status).toBe(400);
    expect((await call('POST', '/auth/register', { email: m.email.toUpperCase(), password: PW, name: 'x' })).status).toBe(409);
    expect((await call('POST', '/auth/register', { email: `n-${randomUUID()}@example.com`, password: PW, name: 'a\u0000b' })).status).toBe(400);
    expect((await call('POST', '/auth/login', { email: m.email, password: 'wrong wrong wrong' })).status).toBe(401);
    expect((await call('GET', '/me')).status).toBe(401);
    expect((await call('GET', '/me', undefined, { cookie: m.h.cookie + 'x' })).status).toBe(401);
    const me = await call('GET', '/me', undefined, m.h);
    expect(me.body).toMatchObject({ email: m.email, fee_bps: 50 });
    expect(JSON.stringify(me.body)).not.toMatch(/hash|token_version/);
  });

  test('login is rate limited per client, not globally', async () => {
    const from = (ip: string) => call('POST', '/auth/login', { email: 'nobody@example.com', password: 'x' }, { 'x-forwarded-for': ip });
    const codes = (await Promise.all(Array.from({ length: 12 }, () => from('203.0.113.9')))).map((r) => r.status);
    expect(codes).toContain(429);
    expect((await from('203.0.113.10')).status).toBe(401);
  });

  test('password reset: silent for unknown emails, single use, ends old sessions', async () => {
    const m = await signup();
    const sent: string[] = [];
    const spy = jest.spyOn(mailer, 'send').mockImplementation(async (...a: any[]) => { sent.push(a[0], a[2]); });
    expect((await call('POST', '/auth/forgot', { email: 'ghost@example.com' })).status).toBe(202);
    expect((await call('POST', '/auth/forgot', { email: m.email })).status).toBe(202);
    for (let i = 0; i < 50 && !sent.length; i++) await new Promise((r) => setTimeout(r, 20));
    expect(sent[0]).toBe(m.email);
    expect(sent).toHaveLength(2);
    const token = /https:\/\/velo\.test\/reset\?token=(\S+)/.exec(sent[1])![1];
    const next = 'a brand new password';
    expect((await call('POST', '/auth/reset', { token: 'wrong', password: next })).status).toBe(400);
    const both = await Promise.all([1, 2].map(() => call('POST', '/auth/reset', { token, password: next })));
    expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
    expect((await call('GET', '/me', undefined, m.h)).status).toBe(401);
    expect((await call('POST', '/auth/login', { email: m.email, password: PW })).status).toBe(401);
    expect((await call('POST', '/auth/login', { email: m.email, password: next })).status).toBe(200);
    spy.mockRestore();
  });

  test('expired reset token is refused', async () => {
    const m = await signup();
    const { sha256 } = await import('./lib/crypto');
    await db.query(`INSERT INTO password_resets VALUES ($1, $2, now() - interval '1 second')`, [m.id, sha256('t-' + m.id)]);
    expect((await call('POST', '/auth/reset', { token: 't-' + m.id, password: PW })).status).toBe(400);
  });

  test('changing the password keeps this session and ends the others', async () => {
    const m = await signup();
    expect((await call('POST', '/auth/password', { current_password: 'nope', new_password: 'another password' }, m.h)).status).toBe(403);
    const r = await call('POST', '/auth/password', { current_password: PW, new_password: 'another password' }, m.h);
    expect(r.status).toBe(200);
    expect((await call('GET', '/me', undefined, m.h)).status).toBe(401);
    expect((await call('GET', '/me', undefined, { cookie: r.cookie })).status).toBe(200);
  });

  test('payout address needs the password, a real account, a trustline, and a session', async () => {
    const m = await signup();
    const good = Keypair.random().publicKey(), bare = Keypair.random().publicKey();
    accounts.set(good, { sequence: '1', balances: [line('0')] });
    accounts.set(bare, { sequence: '1', balances: [{ balance: '5' }] });
    const set = (stellar_address: string, current_password?: string, h: Record<string, string> = m.h) => call('PATCH', '/me', { stellar_address, current_password }, h);
    expect((await set(good)).status).toBe(403);
    expect((await set(good, 'wrong')).status).toBe(403);
    expect((await set('GNOPE', PW)).status).toBe(400);
    expect((await set(Keypair.random().publicKey(), PW)).body.message).toMatch(/does not exist/);
    expect((await set(bare, PW)).body.message).toMatch(/trustline/);
    expect((await set(treasury.publicKey(), PW)).status).toBe(400);
    const key = (await call('POST', '/api-keys', { name: 'k' }, m.h)).body.key;
    const bearer = { authorization: `Bearer ${key}` };
    expect((await set(good, PW, bearer)).status).toBe(403);
    expect((await call('POST', '/api-keys', { name: 'k2' }, bearer)).status).toBe(403);
    expect((await call('GET', '/invoices', undefined, bearer)).status).toBe(200);
    expect((await set(good, PW)).body.stellar_address).toBe(good);
    expect((await call('PATCH', '/me', { name: 'Renamed' }, m.h)).body).toMatchObject({ name: 'Renamed', stellar_address: good });
  });

  test('invoices: validation, idempotency, tenant isolation, cursor', async () => {
    const a = await signup(), b = await signup();
    for (const amount_usdc of ['0', '-1', '1e3', '1000001', '1.12345678', 5]) expect((await call('POST', '/invoices', { amount_usdc }, a.h)).status).toBe(400);
    const h = { ...a.h, 'idempotency-key': 'order-1' };
    const twice = await Promise.all([1, 2].map(() => call('POST', '/invoices', { amount_usdc: '25' }, h)));
    expect(twice[0].body.id).toBe(twice[1].body.id);
    expect(twice[0].body).toMatchObject({ gross_usdc: '25.3750000', payment_url: `https://velo.test/pay/${twice[0].body.id}` });
    expect((await call('POST', '/invoices', { amount_usdc: '26' }, h)).status).toBe(409);
    expect((await call('POST', '/invoices', { amount_usdc: '26' }, { ...b.h, 'idempotency-key': 'order-1' })).status).toBe(201);
    const id = twice[0].body.id;
    expect((await call('GET', `/invoices/${id}`, undefined, b.h)).status).toBe(404);
    expect((await call('POST', `/invoices/${id}/cancel`, undefined, b.h)).status).toBe(404);
    await call('POST', '/invoices', { amount_usdc: '1' }, a.h);
    const p1 = await call('GET', '/invoices?limit=1', undefined, a.h);
    const p2 = await call('GET', `/invoices?limit=1&cursor=${p1.body.next_cursor}`, undefined, a.h);
    expect(p2.body.data[0].id).toBe(id);
    const forged = Buffer.from(`2026-99-99|${id}`).toString('base64url');
    expect((await call('GET', `/invoices?cursor=${forged}`, undefined, a.h)).status).toBe(400);
  });

  test('partial payment lowers the amount due and blocks cancelling; late money does not count', async () => {
    const m = await signup();
    const { id } = (await call('POST', '/invoices', { amount_usdc: '10' }, m.h)).body;
    await pay(id, '4', 'underpaid');
    const pub = (await call('GET', `/public/invoices/${id}`)).body;
    expect(pub).toMatchObject({ received_usdc: '4.0000000', remaining_usdc: '6.3000000', pay: { amount: '6.3' } });
    expect(JSON.stringify(pub)).not.toContain(m.email);
    expect((await call('POST', `/invoices/${id}/cancel`, undefined, m.h)).status).toBe(400);
    await pay(id, '100', 'late');
    expect((await call('GET', `/invoices/${id}`, undefined, m.h)).body).toMatchObject({ remaining_usdc: '6.3000000', payments: [{ outcome: 'underpaid' }, { outcome: 'late' }] });
  });

  test('prepare-tx explains what the payer has to fix', async () => {
    const m = await signup();
    const { id } = (await call('POST', '/invoices', { amount_usdc: '10' }, m.h)).body;
    const payer = Keypair.random().publicKey();
    const prep = () => call('GET', `/public/invoices/${id}/prepare-tx?payer=${payer}`);
    expect((await prep()).body.message).toMatch(/does not exist/);
    accounts.set(payer, { sequence: '7', balances: [line('10.2999999')] });
    expect((await prep()).body.message).toMatch(/Not enough USDC/);
    accounts.set(payer, { sequence: '7', balances: [line('10.3000000')] });
    expect((await prep()).body.xdr).toBeTruthy();
    expect((await call('POST', `/invoices/${id}/cancel`, undefined, m.h)).body.status).toBe('cancelled');
    expect((await prep()).status).toBe(410);
  });

  test('checkout stream pushes changes as they commit', async () => {
    const m = await signup();
    const { id } = (await call('POST', '/invoices', { amount_usdc: '10' }, m.h)).body;
    const res = await fetch(`${base}/public/invoices/${id}/events`);
    const reader = res.body!.getReader();
    let text = '';
    const until = async (s: string) => { while (!text.includes(s)) text += new TextDecoder().decode((await reader.read()).value); };
    await until('"pending"');
    await pay(id, '4', 'underpaid');
    await db.query(`SELECT pg_notify('invoice_events', $1)`, [JSON.stringify({ invoice_id: id })]);
    await until('"received_usdc":"4.0000000"');
    await reader.cancel();
  });

  test('webhooks: signed, retried on failure, dead after the last attempt', async () => {
    const m = await signup();
    const hook = (await call('POST', '/webhooks', { url: `${process.env.HORIZON_URL}/hook` }, m.h)).body;
    const { verifyWebhook } = await import('./lib/crypto');
    const add = (attempts: number) => db.one(`INSERT INTO webhook_deliveries (webhook_id, event_type, payload, attempts, next_retry_at) VALUES ($1, 'invoice.paid', '{"a":1}', $2, now() + interval '1 hour') RETURNING id, event_type, payload, attempts`, [hook.id, attempts]);
    const row = await db.one('SELECT url, secret_enc, active FROM webhooks WHERE id = $1', [hook.id]);
    await worker.deliver({ ...(await add(0)), ...row });
    expect(verifyWebhook(hooks[0].body, String(hooks[0].headers['x-velo-signature']), hook.secret)).toBe(true);
    hookStatus = 500;
    await worker.deliver({ ...(await add(0)), ...row });
    await worker.deliver({ ...(await add(5)), ...row });
    const list = (await call('GET', `/webhooks/${hook.id}/deliveries`, undefined, m.h)).body;
    expect(list.map((d: any) => d.status)).toEqual(['dead', 'pending', 'delivered']);
  });

  describe('settlement', () => {
    const dest = Keypair.random().publicKey();

    test('concurrent runs pay once', async () => {
      const m = await funded();
      const before = submitted;
      await Promise.all([1, 2, 3].map(() => settlement.settleMerchant(m.id, dest)));
      expect(submitted - before).toBe(1);
      expect(await m.unsettled()).toMatchObject({ unsettled_usdc: '0', data: [{ status: 'completed', amount_usdc: '10.0000000' }] });
    });

    test('a definite rejection gives the balance back', async () => {
      const m = await funded();
      submit = () => ({ status: 400, body: { extras: { result_codes: { transaction: 'tx_failed', operations: ['op_no_trust'] } } } });
      await settlement.settleMerchant(m.id, dest);
      expect(await m.unsettled()).toMatchObject({ unsettled_usdc: '10.0000000', data: [{ status: 'failed' }] });
    });

    const ambiguous = async () => {
      const m = await funded();
      submit = () => ({ status: 504, body: {} });
      const s = await settlement.settleMerchant(m.id, dest);
      expect(s.status).toBe('submitting');
      return { ...m, s };
    };

    test('unknown outcome: held, then completed once the chain shows it', async () => {
      const m = await ambiguous();
      await settlement.resolveSubmitting();
      expect(await m.unsettled()).toMatchObject({ unsettled_usdc: '0', data: [{ status: 'submitting' }] });
      chain.set(m.s.tx_hash, { successful: true });
      await settlement.resolveSubmitting();
      expect(await m.unsettled()).toMatchObject({ unsettled_usdc: '0', data: [{ status: 'completed' }] });
    });

    test('unknown outcome: released only after the network clock passes the time bound', async () => {
      const m = await ambiguous();
      ledgerClosedAt = new Date(Date.now() + 3600_000);
      await settlement.resolveSubmitting();
      expect((await m.unsettled()).unsettled_usdc).toBe('0');
      ledgerClosedAt = new Date(Date.now() + 3600_000 + 200_000);
      await settlement.resolveSubmitting();
      expect(await m.unsettled()).toMatchObject({ unsettled_usdc: '10.0000000', data: [{ status: 'failed' }] });
    });

    test('a crash before submitting is released after 10 minutes', async () => {
      const m = await funded();
      const s = await db.one(`INSERT INTO settlements (merchant_id, amount_usdc, destination, created_at) VALUES ($1, 10, $2, now() - interval '11 minutes') RETURNING id`, [m.id, dest]);
      await db.query('UPDATE ledger_entries SET settlement_id = $1 WHERE merchant_id = $2', [s.id, m.id]);
      await settlement.resolveSubmitting();
      expect((await m.unsettled()).unsettled_usdc).toBe('10.0000000');
    });
  });

  test('health reports a stale reconciler without failing', async () => {
    const r = await call('GET', '/health');
    expect(r.status).toBe(200);
    expect(['ok', 'stale', 'unknown']).toContain(r.body.reconciler);
  });
});
