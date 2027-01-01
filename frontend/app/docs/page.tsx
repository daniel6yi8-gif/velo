import Link from 'next/link';
import { SiteFooter, SiteHeader } from '../../lib/ui';
export const metadata = { title: 'Docs', description: 'Create a class award, collect school fees, and get testnet USDC.' };

const Code = ({ children, label }: { children: string; label: string }) => <pre tabIndex={0} aria-label={label}><code>{children}</code></pre>;

export default function Docs() {
  const base = `${(process.env.SITE_URL || 'http://localhost:3000').replace(/\/$/, '')}/api`;
  return (
    <>
      <SiteHeader />
      <main className="wrap prose">
        <h1>Quickstart</h1>
        <p>Velo does two things for education: it locks scholarships until a class reaches its goal, and it collects school fees. Everything here runs on Stellar testnet.</p>

        <h2 id="award">Fund a class</h2>
        <ol>
          <li>The teacher <Link href="/award/new">creates an award</Link>: the goal, a teaching fee, and an amount for each student. One award pays up to eight people, the teacher included.</li>
          <li>The sponsor opens the link and locks the full amount. Students can check it before class starts.</li>
          <li>When every student listed has reached the goal, the teacher confirms it. The sponsor then has up to 5 days to object.</li>
          <li>If the sponsor says nothing, one transaction pays every student and the teacher.</li>
        </ol>
        <p>An award is all or nothing. For students who may finish at different times, create one award each. <Link href="/award/demo">Watch it happen live</Link>.</p>

        <h2 id="fees">Collect school fees</h2>
        <p>Take a test payment, then do the same from your school system. Fee accounts aren’t switched on in the public demo; they need the full Velo server.</p>
        <ul className="toc">
          <li><a href="#payer">Test payer</a></li><li><a href="#first">First payment</a></li><li><a href="#api">API</a></li><li><a href="#webhooks">Webhooks</a></li><li><a href="#edge">Partial and late payments</a></li>
        </ul>

        <h2 id="payer">Set up a test payer</h2>
        <ol>
          <li>Install <a href="https://www.freighter.app" rel="noreferrer">Freighter</a>, create a wallet, and switch it to Test Net.</li>
          <li>Fund the account with test XLM. Freighter offers this for an empty testnet account, or open <code>https://friendbot.stellar.org/?addr=YOUR_ADDRESS</code>.</li>
          <li>Add USDC as an asset (a “trustline”). Use the issuer shown on any Velo checkout page under “Pay manually”. A USDC from a different issuer won’t be matched.</li>
          <li>Get test USDC from <a href="https://faucet.circle.com" rel="noreferrer">Circle’s faucet</a>: choose USDC and Stellar Testnet. This works when the issuer on checkout is Circle’s test issuer.</li>
        </ol>
        <p>Your payout address needs the same trustline before Velo can pay you out. Use a different account from the payer so you can see money arrive.</p>

        <h2 id="first">Take your first payment</h2>
        <ol>
          <li>Create an account and set your payout address in Settings.</li>
          <li>Create an invoice, then open its payment link.</li>
          <li>Pay with Freighter. The page changes to Paid within a few seconds.</li>
        </ol>

        <h2 id="api">Create an invoice from your server</h2>
        <p>Create a key under Developers. Send it as a bearer token, and never put it in browser code. The base URL is <code className="break">{base}</code>.</p>
        <Code label="Create an invoice with curl">{`curl ${base}/invoices \\
  -H "Authorization: Bearer $VELO_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"amount_usdc":"25.00","description":"Spring term, maths","expires_in_minutes":60}'`}</Code>
        <p>Amounts are strings with up to 7 decimals. <code>expires_in_minutes</code> is 5 to 10080 and defaults to 60. Send the family to the <code>payment_url</code> in the response.</p>
        <div className="scroll"><table>
          <thead><tr><th>Request</th><th>What it does</th></tr></thead>
          <tbody>
            <tr><td><code>POST /invoices</code></td><td>Create an invoice</td></tr>
            <tr><td><code>GET /invoices/:id</code></td><td>Status, amount received, and payments</td></tr>
            <tr><td><code>GET /invoices</code></td><td>List; accepts <code>status</code>, <code>limit</code>, <code>cursor</code></td></tr>
            <tr><td><code>POST /invoices/:id/cancel</code></td><td>Cancel a pending invoice</td></tr>
            <tr><td><code>GET /settlements</code></td><td>Balance and payout history</td></tr>
          </tbody>
        </table></div>
        <p>Errors return a 4xx or 5xx status and a <code>message</code>, which is a string or a list of strings. A TypeScript client lives in the <code>sdk</code> folder of the Velo repository; it isn’t published to npm.</p>

        <h2 id="webhooks">Get told when an invoice is paid</h2>
        <p>Add an HTTPS endpoint under Developers and store its signing secret. Velo sends this when an invoice is paid:</p>
        <Code label="Webhook body">{`{
  "id": "evt_118",
  "type": "invoice.paid",
  "created": 1767225600,
  "data": {
    "invoice_id": "…",
    "amount_usdc": "25.0000000",
    "gross_usdc": "25.3750000",
    "paid_usdc": "25.3750000",
    "payer": "G…",
    "tx_hash": "…",
    "paid_at": "…"
  }
}`}</Code>
        <p>Check the signature against the raw request body before you trust it:</p>
        <Code label="Verify a webhook in Node.js">{`import { createHmac, timingSafeEqual } from 'node:crypto';

// header: x-velo-signature: t=<unix seconds>,v1=<hex>
export function verify(rawBody, header, secret) {
  const { t, v1 } = Object.fromEntries(
    header.split(',').map((p) => p.split('=', 2)));
  if (!v1 || !(Math.abs(Date.now() / 1000 - Number(t)) <= 300)) return false;
  const want = createHmac('sha256', secret).update(t + '.' + rawBody).digest();
  const got = Buffer.from(v1, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}`}</Code>
        <p>Reply with any 2xx status within 10 seconds. Otherwise Velo retries after 1, 5, 30, 120, and 720 minutes. The same event can arrive more than once, so use its <code>id</code> to ignore repeats.</p>

        <h2 id="edge">Partial, late, and extra payments</h2>
        <ul>
          <li><strong>Too little:</strong> payments with the same memo add up. The invoice stays open and checkout asks for the rest.</li>
          <li><strong>After expiry:</strong> if the full amount arrives late, the invoice is still marked paid.</li>
          <li><strong>Too much, or twice:</strong> the payment is recorded, but the extra isn’t refunded or added to your balance.</li>
          <li><strong>Wrong or missing memo:</strong> Velo can’t match the payment to an invoice.</li>
        </ul>
      </main>
      <SiteFooter />
    </>
  );
}
