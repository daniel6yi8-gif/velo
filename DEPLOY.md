# Deploying Velo to Railway (testnet)

Four services in one project: **Postgres**, **api**, **reconciler** and **web**, defined in [`.railway/railway.ts`](.railway/railway.ts). All images build from the repo root.

**Only `web` is public.** It proxies `/api/*` to the API over Railway's private network. Merchants' servers use the same path: SDK `baseUrl: 'https://<your-domain>/api'`. Give `api` its own domain only if you have a reason to. Traffic would then arrive by two routes with different proxies in front, so recheck `TRUST_PROXY` for both.

**Not verified yet:** the Docker images (Docker wasn't available where they were written; the CI `images` job builds them) and `railway config plan` (it needs a linked project). The config file type-checks against the `railway` package. Get CI green first.

## First deploy

You need `railway login`, and Railway's GitHub app must have access to the repo.

```bash
railway init --name velo
railway add --database postgres
for s in api reconciler web; do railway add --service $s; done
railway domain --service web --port 3000      # note the URL, or attach your own domain
```

Set the values marked "you" in the table. Pipe secrets so they stay out of shell history:

```bash
openssl rand -hex 32    | railway variable set JWT_SECRET   --stdin --skip-deploys --service api
openssl rand -base64 32 | railway variable set DATA_ENC_KEY --stdin --skip-deploys --service api
stellar keys show velo-treasury | railway variable set TREASURY_SECRET --stdin --skip-deploys --service api
railway variable set PAY_URL=https://<web-domain> CORS_ORIGINS=https://<web-domain> --skip-deploys --service api
railway variable set SITE_URL=https://<web-domain> --skip-deploys --service web
# and TREASURY_PUBLIC_KEY + USDC_ASSET_ISSUER on both api and reconciler; RESEND_API_KEY + EMAIL_FROM on api
```

Then review and apply:

```bash
npm install --no-save railway
railway config plan      # expect no "destroy" lines, and no second Postgres
railway config apply
```

Migrations run as the API's pre-deploy command (`node dist/migrate.js`). If one fails, that deployment stops and the old version keeps serving.

## Environment

| Variable | Service | Value |
|---|---|---|
| `DATABASE_URL` | api, reconciler | set by `railway.ts` |
| `JWT_SECRET` | api | you: `openssl rand -hex 32`. Changing it logs everyone out |
| `DATA_ENC_KEY` | api | you: `openssl rand -base64 32`. **Keep a copy in a password manager**: without it, stored webhook secrets can't be decrypted |
| `TREASURY_PUBLIC_KEY` | api, reconciler | you: `stellar keys address velo-treasury`. Must be the same on both |
| `TREASURY_SECRET` | api | you, **testnet only**. The API refuses to start with it on mainnet |
| `USDC_ASSET_ISSUER` | api, reconciler | you: Circle's testnet issuer (in `.env.example`) or your own |
| `PAY_URL`, `CORS_ORIGINS` | api | you: `https://<web-domain>` |
| `RESEND_API_KEY` | api | you: resend.com → API Keys, sending access only |
| `EMAIL_FROM` | api | you: `Velo <no-reply@yourdomain.com>`, on a domain verified in Resend |
| `TRUST_PROXY` | api | `1`, set by `railway.ts`. Check it as below |
| `API_URL` | web | private API address, set by `railway.ts`. Read at runtime |
| `SITE_URL` | web | you: `https://<web-domain>`. Used in the docs page and link previews |
| `NEXT_PUBLIC_STELLAR_NETWORK` | web | `testnet`. A build argument: changing it needs a rebuild |
| `NEXT_PUBLIC_JOBS_CONTRACT` | web | Optional, paid-by-default prototype. Empty uses the testnet contract in `frontend/lib/jobs.ts`. A build argument: changing it needs a rebuild |
| `NEXT_PUBLIC_TEST_USDC_ISSUER` | web | Optional, only with your own `NEXT_PUBLIC_JOBS_CONTRACT`: the issuer of the USDC it holds. Empty hides the "Get test USDC" button. A build argument |
| `PROTOTYPE_ONLY` | web | `1` serves only the paid-by-default prototype, with no API or database. Leave unset otherwise |
| `CRON_SECRET` | web | Protects `/keeper`, the daily run in `frontend/vercel.json` that pays out overdue jobs nobody has open. Any long random string; without it `/keeper` answers 404. **Railway and other hosts have no schedule yet:** until something calls `/keeper` daily with `Authorization: Bearer <secret>`, only open job pages pay out |

Set `RESEND_API_KEY` and `EMAIL_FROM` together, or remove both from `railway.ts`. Without them, password reset emails are not sent.

## Check after the first deploy

1. `curl https://<web-domain>/api/health` returns `"reconciler":"ok"` (allow a minute).
2. Register, create an invoice, pay it from a testnet wallet. The checkout page flips to Paid.
3. Request a password reset and receive the email.
4. `TRUST_PROXY`. The web server passes `X-Forwarded-For` through without adding to it, so one hop should be right, but Railway documents only `X-Real-IP`, so test it:
   ```bash
   for i in $(seq 12); do curl -s -o /dev/null -w '%{http_code} ' -H "X-Forwarded-For: 10.9.8.$i" -H 'content-type: application/json' \
     -d '{"email":"nobody@example.com","password":"wrong-password"}' https://<web-domain>/api/auth/login; done
   ```
   It must end in `429`. All `401` means clients can fake their IP and dodge the login limit: lower the number. Then log in from a different network straight away. A `429` there means everyone shares one limit: raise the number by one and repeat both checks.

## Monitor

Point an uptime checker at `https://<web-domain>/api/health` and alert on the **body**, since it returns 200 even when these are wrong:

- `reconciler` is not `ok`: payments aren't being picked up. They aren't lost; the reconciler resumes from its saved cursor. Read its logs. A record it can't process also shows up here, on purpose.
- `settlements_stuck` is above 0: a payout has had no final answer from the chain for 2 hours. The API re-checks every 5 minutes and settles it by itself, so this means Horizon is unreachable or something is wrong. Look up its `tx_hash` on-chain before touching it. Never resend by hand.

Also search the reconciler logs for `payment needs attention` (underpaid, late or unmatched money).

## Rollback

Service → Deployments → ⋮ on the previous one → Rollback. This restores the image **and** its variables, within your plan's retention period. It does **not** undo migrations, so keep migrations backward compatible (add first, remove in a later release). Rolling back never undoes payouts already sent.

## Backups

Railway turns on daily, weekly and monthly Postgres backups by default only on Pro and Enterprise. On other plans, enable them in Postgres → Backups. Before relying on them, try "Restore into new service" once.

After restoring an older backup, the reconciler replays payments since that point. **Payouts made since then are not in the restored data and would be paid again.** Before starting the API, remove `TREASURY_SECRET`, which stops the nightly payout, and reconcile the treasury's outgoing payments by hand.

## Limits to know

- Keep `api` and `reconciler` at one replica. The database guards against double credit and double payout, but nothing has been load-tested beyond that.
- `docker compose --profile full up --build` runs the same images locally on http://localhost:3000.
