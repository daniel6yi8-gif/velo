import Link from 'next/link';
import { SiteFooter, SiteHeader } from '../lib/ui';

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main className="land">
        <section className="hero">
          <div>
            <h1>School fees,<br /><mark>settled.</mark></h1>
            <p className="lede">Velo turns a fee into a payment page. A family pays from any Stellar wallet, wherever they live. The invoice marks itself paid within seconds, and your school receives the full amount it asked for.</p>
            <div className="actions"><Link href="/register" className="btn">Create an account</Link><Link href="/award/demo">See scholarships: study pays</Link></div>
            <p className="muted" style={{ marginTop: 24 }}>Testnet preview: every payment uses test USDC with no value.</p>
          </div>
          <figure className="demo" aria-label="Example of a paid Velo checkout">
            <div className="slip">
              <div className="muted">Example Academy</div>
              <div>Maths exam prep, spring term</div>
              <div className="amount">25.375 USDC</div>
              <dl className="sum mono">
                <div><dt>Invoice</dt><dd>25.00</dd></div>
                <div><dt>Fee, 0.5% + 0.25</dt><dd>0.375</dd></div>
              </dl>
              <div className="paid-row"><div className="check sm" aria-hidden>✓</div><div><strong>Paid</strong><div className="muted">Confirmed on Stellar</div></div></div>
            </div>
          </figure>
        </section>

        <section className="band">
          <h2>From fee to payout</h2>
          <ol className="steps">
            <li><h3>Create an invoice</h3><p>Enter the fee and what it covers, or create it from your school system with one API call. You get a link to send home.</p></li>
            <li><h3>The family pays</h3><p>They scan a QR code, open their wallet, or use the Freighter extension. If they send too little, checkout asks for the rest.</p></li>
            <li><h3>You get paid out daily</h3><p>Velo sends the balance to your school’s own Stellar address once a day. Until then, Velo holds it for you.</p></li>
          </ol>
        </section>

        <section className="band">
          <h2>The payer covers the fee</h2>
          <div>
            <p className="fee">0.5% plus 0.25 USDC, added on top of each paid invoice and shown before they pay. No monthly charge.</p>
            <div className="scroll"><table>
              <thead><tr><th className="num">You invoice</th><th className="num">They pay</th><th className="num">You receive</th></tr></thead>
              <tbody className="mono">
                {[['25.00', '25.375', '25.00'], ['100.00', '100.75', '100.00'], ['1,000.00', '1,005.25', '1,000.00']].map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i} className="num">{c}</td>)}</tr>)}
              </tbody>
            </table></div>
          </div>
        </section>

        <section className="band">
          <div><h2>Connect your school system</h2><p className="muted">Create invoices over HTTP. When one is paid, Velo sends a signed webhook and retries it if your server is down.</p><p><Link href="/docs">See the quickstart</Link></p></div>
          <pre tabIndex={0} aria-label="Example API request">{`POST /api/invoices
Authorization: Bearer sk_test_…

{ "amount_usdc": "25.00",
  "description": "Spring term, maths" }

201 Created
{ "status": "pending",
  "gross_usdc": "25.3750000",
  "payment_url": "https://…/pay/…" }`}</pre>
        </section>

        <section className="band">
          <h2>What to know before you try it</h2>
          <div>
            <p>Velo is a preview on Stellar’s test network. It can’t accept real USDC yet, and test balances may be reset.</p>
            <p>Refunds are not automatic. If someone overpays or pays twice, the payment is recorded, but the extra isn’t sent back or added to your balance.</p>
            <p><Link href="/register" className="btn">Create an account</Link></p>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
