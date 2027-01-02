# Velo: study pays

**Students get their scholarship even when the sponsor goes quiet.** A sponsor locks the full amount in a Stellar contract before class starts. When the class reaches its goal, the teacher confirms it and a review clock runs. If the sponsor doesn't object, every student *and the teacher* are paid in one transaction.

**[Watch it happen live](https://velo-prototype-xi.vercel.app)**: about 90 seconds on testnet, no wallet needed, every step links to its transaction.

> **Testnet only, and not audited.** Don't put real money in it. See [What isn't solved](#what-isnt-solved).

## Why

A promised scholarship is usually only a promise: students do the work first, then wait for a sponsor to remember. Velo reverses the default. The money is there before the first lesson, and once the goal is confirmed, doing nothing pays. Students can see their own award locked before they commit, and nobody, the teacher included, can give it away.

<p><img src="docs/demo-start.png" width="240" alt="Demo start: Study pays"> <img src="docs/demo-clock.png" width="240" alt="Scholarship locked, goal confirmed, one-minute clock running"> <img src="docs/demo-paid.png" width="240" alt="Paid: Sam, Zoe and their teacher Ada received their shares in one transaction"></p>

## Who pays for it

Students never do. The customer is the sponsor: a company with a training budget, an alumni group or a community fund that wants to **fund results, not promises**. The plan is a fee added on top of the award and charged only when the class is paid. It isn't built: the current contract takes no fee.

## How it works

```
  teacher              sponsor                Jobs contract (Soroban)       students + teacher
     │── award link ─────▶│                             │                             │
     │                    │── fund: full amount ───────▶│ locked                      │
     │── goal reached ────────────────────────────────▶│ review clock starts         │
     │                    │   (says nothing)            │                             │
     │                    │              anyone ─ release ─▶ every share, one tx ─────▶│
```

| If… | then |
|---|---|
| the teacher doesn't confirm by the deadline | the sponsor takes everything back |
| the sponsor objects in time | the money is on hold: the sponsor drops the objection, **everyone** being paid agrees to return it, or the arbiter divides it |
| the arbiter doesn't answer for 5 days | anyone can close the dispute with an even split, so nobody can freeze the money for good |
| one student's account can't receive USDC | everyone else is paid, and that award waits for them |

**What makes it hold up**

- **No admin and no upgrades.** The arbiter can only touch an award the sponsor objected to, and can only divide it between that award's own people.
- **Payouts need no operator.** `release` is open to anyone. An open award page calls it from a throwaway account when the clock hits zero, and a daily run (`/keeper`) catches pages nobody has open. Neither has a key that can move money.
- **Student names stay off the chain and off our server.** They travel in the link after the `#`, which browsers never send to a server. The contract stores only its SHA-256, and the award page compares amounts, people and deadlines with what was really locked. If they differ it says "Don't start."
- **No shared counter.** Ids come from the sponsor and the offer, so sponsors can lock at the same moment, and funding one offer twice is impossible.

The contract is general, so its code says `client`, `lead` and `job` where the app says sponsor, teacher and award.

| | |
|---|---|
| Contract source | [`contract/src/lib.rs`](contract/src/lib.rs), tests in [`contract/src/test.rs`](contract/src/test.rs) |
| Contract on testnet | [`CD4ZGT6RSM7ANXTIBL23ORSRXWO3DI4TE4PGHOUGF7QO5CJ2UXLLTXWK`](https://stellar.expert/explorer/testnet/contract/CD4ZGT6RSM7ANXTIBL23ORSRXWO3DI4TE4PGHOUGF7QO5CJ2UXLLTXWK) |
| Web app | [`frontend/app/award`](frontend/app/award), chain code in [`frontend/lib/jobs.ts`](frontend/lib/jobs.ts) |
| Built with | Soroban (Rust), USDC as a Stellar asset contract, Next.js, Freighter |

## Run it

```bash
cd frontend && npm ci && npm run build && PROTOTYPE_ONLY=1 npm start   # http://localhost:3000, uses the testnet contract
cd contract && cargo test                                               # contract tests
scripts/jobs-testnet.sh                                                 # deploys a fresh contract and proves the flow live
```

`scripts/jobs-testnet.sh` needs the `stellar` CLI and funded test keys, listed at the top of the file, and a `stellar contract build` first. `scripts/test-money.sh` keeps "Get test USDC" stocked. `NEXT_PUBLIC_JOBS_CONTRACT` points the app at your own contract.

## What isn't solved

- The contract hasn't been audited, and holding scholarship money needs legal advice in each market.
- **Nothing checks the result.** The teacher who confirms it is also paid from the award. The sponsor's review time is the only check, so a silent sponsor pays a false claim too.
- An award is all or nothing: one student who misses the goal holds up everyone on it. Use one award per student when that matters.
- Students depend on the teacher confirming in time. If the teacher never does, the sponsor can take everything back.
- Adults only. Under-18s need guardian consent and their own legal rules, and none of that is built.
- Everyone needs a Stellar wallet. The app buys test USDC for sponsors on testnet; real money needs a card or bank on-ramp, and students need a way to cash out.
- Nobody is notified yet when an award changes; people keep the page open or come back to it.
- If nobody has the page open, payout can take up to a day, and one daily run handles roughly 20 awards. Real use needs a keeper that runs all the time.
- Links point at one contract. Moving to a new contract leaves old awards reachable only on chain.
- An even split after a silent arbiter is a blunt rule: a sponsor can object to a good result and get half back if the arbiter never acts.

---

# Also in this repo: school fees

The project started here on 4 December 2026, as general USDC invoicing. It is a separate flow with its own backend, and now presents itself as a way for schools to collect fees. The API still calls a school a merchant.

Accept USDC on Stellar. A school creates an invoice, the family scans a QR code (or uses Freighter), and the invoice flips to **Paid** a few seconds later. Velo then pays the merchant's net balance out daily.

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
