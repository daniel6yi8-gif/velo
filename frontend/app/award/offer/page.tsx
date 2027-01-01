'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { errMsg, when } from '../../../lib/api';
import { act, connect, Declined, findJob, ledgerTime, toHex, warm } from '../../../lib/jobs';
import { fmt, toStroops } from '../../../lib/money';
import { TestMoney } from '../../../lib/TestMoney';
import { decode, fingerprint, span, total, type Offer } from '../../../lib/offer';

export default function OfferPage() {
  const router = useRouter();
  const [offer, setOffer] = useState<Offer | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(0); // Stellar's clock, in seconds
  useEffect(() => { ledgerTime().then(setNow, () => undefined); }, []);
  useEffect(() => { warm(); const read = () => setOffer(decode(location.hash)); read(); addEventListener('hashchange', read); return () => removeEventListener('hashchange', read); }, []);

  if (offer === undefined) return <p className="muted">Loading…</p>;
  if (!offer) return <><h1>This link is incomplete</h1><p>Ask for the full link again. Parts of it may have been cut off.</p></>;
  const lead = offer.payees[0].name || 'the teacher';

  async function lock(o: Offer) {
    setBusy(true); setError('');
    try {
      const hash = location.hash, me = await connect();
      if (o.payees.some((p) => p.address === me)) throw new Declined('This wallet is one of the people being paid. The sponsor has to lock the money from their own wallet.');
      const terms = await fingerprint(hash);
      const known = await findJob(me, terms);
      if (!known && await ledgerTime().catch(() => { throw new Declined('Can’t reach Stellar right now. Nothing happened; try again.'); }) >= o.expires) { setNow(o.expires); throw new Declined(`This offer has expired. Ask ${lead} for a new link.`); }
      const id = known ?? await act<Uint8Array>(me, 'fund', { client: me, payees: o.payees.map((p) => [p.address, toStroops(p.amount)]), terms, deliver_secs: BigInt(o.deliverSecs), review_secs: BigInt(o.reviewSecs) });
      router.push(`/award/${toHex(id)}${hash}`);
    } catch (e) { setError(errMsg(e)); setBusy(false); }
  }

  return (
    <>
      <p className="muted">{lead} is asking you to sponsor a class</p>
      <h1 className="break">{offer.title}</h1>
      {offer.details && <p className="break lines">{offer.details}</p>}
      <p className="amount">{fmt(total(offer))} <small>USDC</small></p>
      <dl className="sum">{offer.payees.map((p, i) => <div key={i}><dt className="break">{p.name}{i ? '' : ' (teacher)'}</dt><dd className="mono">{fmt(p.amount)}</dd></div>)}</dl>
      <h2>How your money is protected</h2>
      <ul className="plain">
        <li>It’s locked in a contract on Stellar. {lead} can’t take it, and neither can Velo.</li>
        <li>If {lead} hasn’t confirmed the goal within <strong>{span(offer.deliverSecs)}</strong> of you locking it, you can take it all back.</li>
        <li>{lead} confirms the result and is also paid from this money, so ask to see the evidence. You then have <strong>{span(offer.reviewSecs)}</strong> to object. <strong>If you say nothing, everyone is paid.</strong></li>
        <li>If you object, the money stays locked until you drop the objection, everyone being paid agrees to return it, or Velo’s arbiter decides how to split it. After 5 days without a decision, it’s split evenly.</li>
      </ul>
      {now >= offer.expires ? <p className="notice">This offer expired on {when(new Date(offer.expires * 1000).toISOString())}. Ask {lead} for a new link. If you already locked the money, the button still opens your award.</p> : <p className="muted">Offer valid until {when(new Date(offer.expires * 1000).toISOString())}.</p>}
      <button className="primary full" disabled={busy} onClick={() => lock(offer)}>{busy ? 'Continue in Freighter…' : now >= offer.expires ? 'Open my award' : `Lock ${fmt(total(offer))} USDC`}</button>
      {error && <p className="error" role="alert">{error}</p>}
      <TestMoney need={total(offer)} />
      <p className="muted center">Testnet prototype. Use test USDC only.</p>
    </>
  );
}
