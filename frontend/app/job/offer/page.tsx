'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { errMsg, when } from '../../../lib/api';
import { act, connect, Declined, warm } from '../../../lib/jobs';
import { fmt, toStroops } from '../../../lib/money';
import { decode, fingerprint, span, total, type Offer } from '../../../lib/offer';

export default function OfferPage() {
  const router = useRouter();
  const [offer, setOffer] = useState<Offer | null | undefined>();
  const [busy, setBusy] = useState(false);
  const [unsure, setUnsure] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { warm(); const read = () => setOffer(decode(location.hash)); read(); addEventListener('hashchange', read); return () => removeEventListener('hashchange', read); }, []);

  if (offer === undefined) return <p className="muted">Loading…</p>;
  if (!offer) return <><h1>This link is incomplete</h1><p>Ask for the full link again. Parts of it may have been cut off.</p></>;
  const lead = offer.payees[0].name || 'the worker';
  const late = offer.deliverBy * 1000 <= Date.now();

  async function lock(o: Offer) {
    setBusy(true); setError('');
    try {
      const hash = location.hash, me = await connect();
      if (o.payees.some((p) => p.address === me)) throw new Declined('This wallet is one of the people being paid. The client has to lock the money from their own wallet.');
      const id = await act<bigint>(me, 'fund', { client: me, payees: o.payees.map((p) => [p.address, toStroops(p.amount)]), terms: await fingerprint(hash), deliver_by: BigInt(o.deliverBy), review_secs: BigInt(o.reviewSecs) });
      router.push(`/job/${id}${hash}`);
    } catch (e) { setError(errMsg(e)); setUnsure(!(e instanceof Declined)); setBusy(false); }
  }

  return (
    <>
      <p className="muted">{lead} is ready to start</p>
      <h1 className="break">{offer.title}</h1>
      {offer.details && <p className="break lines">{offer.details}</p>}
      <p className="amount">{fmt(total(offer))} <small>USDC</small></p>
      <dl className="sum">{offer.payees.map((p, i) => <div key={i}><dt className="break">{p.name}</dt><dd className="mono">{fmt(p.amount)}</dd></div>)}</dl>
      <h2>How your money is protected</h2>
      <ul className="plain">
        <li>It’s locked in a contract on Stellar. {lead} can’t take it, and neither can Velo.</li>
        <li>If nothing is delivered by <strong>{when(new Date(offer.deliverBy * 1000).toISOString())}</strong>, you can take it all back.</li>
        <li>After delivery you have <strong>{span(offer.reviewSecs)}</strong> to object. <strong>If you say nothing, everyone is paid.</strong></li>
        <li>If you object, the money stays locked until you two agree or Velo’s arbiter decides how to split it.</li>
      </ul>
      {late ? <p className="notice">The delivery date has passed. Ask {lead} for a new link.</p>
        : <button className="primary full" disabled={busy || unsure} onClick={() => lock(offer)}>{busy ? 'Continue in Freighter…' : `Lock ${fmt(total(offer))} USDC`}</button>}
      {error && <p className="error" role="alert">{error}</p>}
      <p className="muted center">Testnet prototype. Use test USDC only.</p>
    </>
  );
}
