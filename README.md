# Velo

Accept USDC on Stellar. A merchant creates an invoice, the payer scans a QR code (or uses Freighter), and the invoice flips to **Paid** a few seconds later. Velo then pays the merchant's net balance out daily.

> Status: **testnet only.** The full flow below has been run end to end against Stellar testnet. It is not ready for real money: see [Before mainnet](#before-mainnet).

## How a payment flows

```
payer wallet ──USDC + MEMO_ID──▶ treasury account (Stellar)
                                      │ Horizon SSE
                                      ▼
                         reconciler (Rust) ── one Postgres transaction per payment:
                           payment_event · invoice=paid · ledger credit · webhook outbox rows
                           · NOTIFY · cursor          (keyed by Horizon paging_token → replay-safe)
                                      │
            API (NestJS) ◀── LISTEN ──┘──▶ SSE to checkout page ("Paid ✓")
                 ├─ webhook worker: signs + delivers outbox rows, retries 1/5/30/120/720 min
                 └─ settlement (02:00 daily): treasury ──net USDC──▶ merchant payout address
```

| Dir | What | Stack |
|---|---|---|
| `db/migrations` | Schema. Money is `NUMERIC(18,7)` everywhere. | PostgreSQL |
| `backend` | Auth, API keys, invoices, checkout API, SSE, webhooks, settlement | NestJS 11, pg, stellar-sdk |
| `reconciler` | Horizon payment stream → invoice matching | Rust, tokio, sqlx |
| `frontend` | Landing page, docs, merchant dashboard, hosted checkout (`/pay/:id`). Browsers only talk to this origin; `/api/*` is proxied to the API. | Next.js 16 |
| `sdk` | `@velo/pay`: create invoices, verify webhooks | TypeScript, zero deps |

Each invoice gets a unique numeric `ref` (a global Postgres sequence, so no race). Payers send to the treasury with `MEMO_ID = ref`. The reconciler also accepts muxed (`M...`) destinations, using Horizon's `to_muxed_id`.

## Run it locally (testnet)

Needs Node 22+, Rust stable, Postgres 15+ (`docker compose up -d` gives you one), and the `stellar` CLI.

```bash
cp .env.example .env        # fill in secrets and keys (see below)
cd backend && npm ci && npm run migrate && npm run dev       # :3001
cd reconciler && set -a && . ../.env && set +a && cargo run --release
cd frontend && npm ci && npm run build && npm start          # :3000
```

To create testnet accounts and a test USDC asset with your own issuer (Circle's testnet faucet is web-only):

```bash
for k in velo-issuer velo-treasury velo-payer; do stellar keys generate $k --network testnet --fund; done
for k in velo-treasury velo-payer; do stellar tx new change-trust --source $k --line USDC:$(stellar keys address velo-issuer) --network testnet; done
stellar tx new payment --source velo-issuer --destination velo-payer --asset USDC:$(stellar keys address velo-issuer) --amount 10000000000 --network testnet
```

To deploy, see [DEPLOY.md](DEPLOY.md).

Then set `TREASURY_PUBLIC_KEY`, `TREASURY_SECRET` and `USDC_ASSET_ISSUER` in `.env`. Run one settlement pass with `cd backend && npm run settle`.

## Check it

```bash
createdb velo_test && scripts/verify.sh      # every build, test, lint and audit
# real payments on testnet against the running stack (start the API with WEBHOOK_ALLOW_PRIVATE=true):
PAYER_SECRET=$(stellar keys show velo-payer) PAYOUT_ADDRESS=G... node scripts/e2e-testnet.mjs
```

## API

Dashboard calls use an httpOnly `velo_session` cookie. Server-to-server calls use `Authorization: Bearer sk_test_…`.

| | |
|---|---|
| `POST /auth/register` · `POST /auth/login` · `POST /auth/logout` · `GET/PATCH /me` | session only. Changing `stellar_address` (payout address) needs `current_password`, and the account must hold a USDC trustline |
| `POST /auth/forgot` · `POST /auth/reset` · `POST /auth/password` | password reset by email (30 min, single use) and change; both end every other session |
| `POST/GET /api-keys` · `DELETE /api-keys/:id` | session only; the key is shown once and only its sha256 is stored |
| `POST /invoices {amount_usdc:"12.50", description?, expires_in_minutes?}` | fee: standard is 50 bps + 0.25, pro is 30 bps + 0.10. **The payer pays the fee.** Send an `Idempotency-Key` header to make retries safe. |
| `GET /invoices?cursor&limit&status` · `GET /invoices/:id` · `POST /invoices/:id/cancel` | cursor pagination |
| `GET /public/invoices/:id` · `…/prepare-tx?payer=G…` · `…/events` (SSE) | checkout; no auth, no merchant PII |
| `POST/GET /webhooks` · `GET /webhooks/:id/deliveries` · `POST /webhooks/deliveries/:id/retry` | the secret is shown once and stored encrypted (AES-256-GCM) |
| `GET /settlements` | unsettled balance and payout history |

Webhooks are signed with `x-velo-signature: t=<unix>,v1=<hmac-sha256("t.body")>`. Verify them with the SDK:

```ts
import { VeloClient } from '@velo/pay';
const velo = new VeloClient({ apiKey: process.env.VELO_KEY!, baseUrl: 'https://api.example.com' });
const inv = await velo.invoices.create({ amount_usdc: '12.50', description: 'Order #42' });
// redirect the payer to inv.payment_url
const event = VeloClient.webhooks.construct(rawBody, req.headers['x-velo-signature'], process.env.VELO_WHSEC!);
```

## Money-safety properties (tested)

- **Exactly-once credit.** `payment_events.paging_token` is unique and `ledger_entries.invoice_id` is unique, so a replayed Horizon stream changes nothing (`reconciler` DB test).
- **Partial payments add up.** An underpaid invoice stays pending, checkout asks for the remainder, and it is paid once the transfers cover it. **Payments after expiry** still mark the invoice paid, because the money is the merchant's. A **second payment** for a paid invoice is recorded as `late`, for a manual refund.
- **Settlement can't double-pay.** Ledger rows are attached to the settlement *before* submitting. A definite Horizon rejection releases them for the next run (verified live with `op_no_trust`). An ambiguous failure (timeout, 5xx or crash) stays `submitting` and is never resubmitted; every 5 minutes it is checked against the chain and either completed, or released once it is an hour past its time bound on the network's own clock and still not there.
- **Webhooks use an outbox.** Delivery rows are written in the same transaction as the payment, leased with `FOR UPDATE SKIP LOCKED`, and sent only to the public IP that was checked. Redirects are not followed.
- **A leaked API key can't redirect payouts.** Payout address, API keys and passwords need a dashboard session.

## Prototype: paid by default

A separate experiment, testnet only, at `/job/new`. A client locks the full price before work starts; after delivery, silence means everyone on the job is paid in one transaction. `contract/` holds the money (no admin, no upgrades), the offer travels in the link, and no Velo server is involved.

- `scripts/jobs-testnet.sh` proves the contract live. `scripts/test-money.sh` keeps the "Get test USDC" button stocked; its header lists the steps after a testnet reset. `NEXT_PUBLIC_JOBS_CONTRACT` points the web app at another deployment.
- Not audited. Known gaps: a dispute the arbiter never answers stays locked, nobody is notified, someone has to press "Pay everyone now", and a subcontractor is only protected once the lead marks the job delivered (if the lead never does, the client can take everything back).

## Deliberately not built

The founders' bible asked for more than this. These were cut on purpose:

- **Soroban Treasury and Compliance contracts.** Payments land in a classic account, so a contract can't move those funds without the account's own signature, and Stellar's native multisig already provides threshold signing. The proposed `is_allowed` (allow-list AND not blocked) would reject every first-time payer. Publishing who you flagged on-chain is a liability, not a moat.
- **Redis.** Postgres `LISTEN/NOTIFY` (transactional, sent on commit) and an outbox table replace pub/sub and Streams.
- **KMS, Terraform, OpenTelemetry, Sentry, widget script, email verification, refresh-token rotation, RLS.** Tenant isolation is enforced by `merchant_id` in every query instead.

## Before mainnet

1. **Regulatory.** Holding customer funds in a treasury and paying out later is custodial money transmission (FinCEN MSB plus state licenses in the US). Get a legal opinion, or switch to non-custodial: pay the merchant's own address directly and bill fees separately.
2. Treasury signing: native multisig or KMS. The API refuses to start with `TREASURY_SECRET` on mainnet.
3. Real sanctions screening (TRM, Chainalysis or similar) instead of `BLOCKED_ADDRESSES`.
4. Alerts on `/health`: `reconciler` not `ok`, or `settlements_stuck` above 0.
5. Refunds are manual: overpayments, payments to a paid or cancelled invoice, transfers without a memo, and partial payments nobody completes stay in the treasury and are only recorded in `payment_events`.
6. Terms and privacy pages are drafts. Have a lawyer review them.

MIT licensed.
