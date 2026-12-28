// Live money-path check on Stellar testnet, through the public web origin:
// sign up -> payout address -> API key + webhook -> invoice -> two partial payments -> SSE "paid" -> signed webhook -> payout.
// Needs the stack running (API with WEBHOOK_ALLOW_PRIVATE=true) and:
//   PAYER_SECRET     funded testnet account holding the test USDC
//   PAYOUT_ADDRESS   testnet account with a trustline to it
//   SETTLE_CMD       optional: command that runs one settlement pass
import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(new URL('../backend/package.json', import.meta.url));
const { Asset, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder } = require('@stellar/stellar-sdk');
const { verifyWebhook } = require('./dist/lib/crypto.js');

const WEB = process.env.WEB_URL ?? 'http://localhost:3000';
const payer = Keypair.fromSecret(process.env.PAYER_SECRET);
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
const t0 = Date.now();
const ok = (cond, label) => { if (!cond) { console.error(`FAIL ${label}`); process.exit(1); } console.log(`ok   ${label} (${((Date.now() - t0) / 1000).toFixed(1)}s)`); };
setTimeout(() => ok(false, 'finished within 120s'), 120_000).unref();

let cookie = '';
async function call(method, path, body, headers = {}) {
  const res = await fetch(`${WEB}/api${path}`, { method, headers: { 'content-type': 'application/json', ...(cookie && { cookie }), ...headers }, body: body && JSON.stringify(body) });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : undefined;
}
async function send(pay, amount) {
  const tx = new TransactionBuilder(await horizon.loadAccount(payer.publicKey()), { fee: '1000', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: pay.destination, asset: new Asset(pay.asset_code, pay.asset_issuer), amount }))
    .addMemo(Memo.id(pay.memo)).setTimeout(60).build();
  tx.sign(payer);
  return (await horizon.submitTransaction(tx)).hash;
}
const waitFor = async (fn, label, ms = 40_000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 200))) if (await fn()) return ok(true, label);
  ok(false, label);
};

const hooks = [];
const hookServer = createServer((req, res) => { let b = ''; req.on('data', (d) => (b += d)); req.on('end', () => { hooks.push({ body: b, sig: req.headers['x-velo-signature'] }); res.end('ok'); }); }).listen(0);

await call('POST', '/auth/register', { email: `e2e-${randomUUID()}@example.com`, password: 'e2e password 123', name: 'E2E Shop' });
ok(cookie.startsWith('velo_session='), 'register sets a session on the web origin');
const me = await call('PATCH', '/me', { stellar_address: process.env.PAYOUT_ADDRESS, current_password: 'e2e password 123' });
ok(me.stellar_address === process.env.PAYOUT_ADDRESS, 'payout address accepted after a live trustline check');
const { key } = await call('POST', '/api-keys', { name: 'e2e' });
const hook = await call('POST', '/webhooks', { url: `http://127.0.0.1:${hookServer.address().port}/` });
const inv = await call('POST', '/invoices', { amount_usdc: '2', description: 'E2E order' }, { cookie: '', authorization: `Bearer ${key}` });
ok(inv.payment_url.endsWith(`/pay/${inv.id}`), `invoice created with an API key: ${inv.payment_url}`);

const events = [];
const stream = await fetch(`${WEB}/api/public/invoices/${inv.id}/events`);
(async () => { for await (const c of stream.body.pipeThrough(new TextDecoderStream())) for (const l of c.split('\n')) if (l.startsWith('data: ')) events.push(JSON.parse(l.slice(6))); })().catch(() => {});

let pub = await call('GET', `/public/invoices/${inv.id}`);
ok(pub.pay.amount === '2.26', 'checkout asks for amount + fee (2.26)');
await send(pub.pay, '1');
await waitFor(() => events.some((e) => e.status === 'pending' && e.received_usdc === '1.0000000'), 'checkout stream shows the partial payment');
pub = await call('GET', `/public/invoices/${inv.id}`);
ok(pub.pay.amount === '1.26', 'checkout now asks for the remaining 1.26');
const hash = await send(pub.pay, pub.pay.amount);
await waitFor(() => events.some((e) => e.status === 'paid' && e.tx_hash === hash), 'checkout stream shows paid');
await waitFor(() => hooks.length === 1, 'webhook delivered', 15_000);
ok(verifyWebhook(hooks[0].body, hooks[0].sig, hook.secret) && JSON.parse(hooks[0].body).data.invoice_id === inv.id, `webhook signature verifies, paid_usdc=${JSON.parse(hooks[0].body).data.paid_usdc}`);
ok(Number((await call('GET', '/settlements')).unsettled_usdc) === 2, 'merchant is owed exactly 2');

if (process.env.SETTLE_CMD) {
  execSync(process.env.SETTLE_CMD, { stdio: 'ignore' });
  const s = await call('GET', '/settlements');
  ok(Number(s.unsettled_usdc) === 0 && s.data[0].status === 'completed', 'payout completed, balance is zero');
  const ops = await horizon.operations().forTransaction(s.data[0].tx_hash).call();
  ok(ops.records[0].to === process.env.PAYOUT_ADDRESS && ops.records[0].amount === '2.0000000', `payout is on chain: ${s.data[0].tx_hash}`);
}
hookServer.close();
console.log('E2E PASSED');
process.exit(0);
