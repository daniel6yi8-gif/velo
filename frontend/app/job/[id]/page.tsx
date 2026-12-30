'use client';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { errMsg, when } from '../../../lib/api';
import { Copy } from '../../../lib/Copy';
import { act, connect, getJob, STATUS, type Job } from '../../../lib/jobs';
import { countdown, fmt } from '../../../lib/money';
import { decode, fingerprint, matches, span, type Offer } from '../../../lib/offer';

export default function JobPage() {
  const { id } = useParams<{ id: string }>();
  const [job, setJob] = useState<Job | null | undefined>();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [wrong, setWrong] = useState(false);
  const [me, setMe] = useState('');
  const [now, setNow] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');

  const load = useCallback(async () => {
    if (!/^\d{1,18}$/.test(id)) return setJob(null);
    try {
      const j = await getJob(id);
      setJob(j);
      // Show the description only if it is exactly what the client signed.
      const same = j && (await fingerprint(location.hash)).every((b, i) => b === j.terms[i]);
      const o = decode(location.hash);
      setOffer(same ? o : null);
      setWrong(!!j && location.hash.length > 1 && !(same && o && matches(j, o)));
    } catch { setJob((old) => old); setError((e) => e || 'Can’t reach Stellar right now. Trying again.'); return; }
    setError((e) => (e.startsWith('Can’t reach') ? '' : e));
  }, [id]);
  useEffect(() => {
    setUrl(location.href); setNow(Date.now()); void load();
    const poll = setInterval(() => { if (!document.hidden) void load(); }, 5000), tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(tick); };
  }, [load]);

  if (job === undefined) return <p className={error ? 'error' : 'muted'}>{error || 'Reading the job from Stellar…'}</p>;
  if (job === null) return <><h1>Job not found</h1><p>Check the link, or ask whoever sent it.</p></>;

  const s = STATUS[job.status];
  const lead = job.shares[0].to;
  const left = Number(job.release_at) * 1000 - now;
  const overdue = s === 'funded' && now > Number(job.deliver_by) * 1000;
  const due = s === 'delivered' && left <= 0;
  const name = (i: number) => offer?.payees[i]?.name || `${job.shares[i].to.slice(0, 5)}…${job.shares[i].to.slice(-5)}`;
  const leadName = offer?.payees[0].name || 'The worker';
  const role = me === job.client ? 'client' : me === lead ? 'lead' : '';

  const run = (method: Parameters<typeof act>[1], extra: Record<string, unknown> = {}, ask?: string) => async () => {
    if (ask && !confirm(ask)) return;
    setBusy(true); setError('');
    try { await act(me, method, { id: BigInt(id), ...extra }); await load(); } catch (e) { setError(errMsg(e)); await load(); } finally { setBusy(false); }
  };
  const HEAD = { funded: wrong ? 'Don’t start.' : 'Funded.', delivered: due ? 'Time’s up.' : 'Delivered.', disputed: 'On hold.', released: 'Paid.', refunded: 'Returned.' }[s];
  const SUB = {
    funded: wrong ? 'What the client locked doesn’t match this link. The amounts below are what is really locked. Sort it out with them first.' : !offer ? 'Money is locked. Check the terms with the full link before you start.' : overdue ? 'The delivery date has passed. The client can take the money back.' : 'The money is locked. Start work.',
    delivered: due ? 'The client didn’t object. Everyone can be paid now.' : 'Silence pays. Unless the client objects before this reaches zero, anyone on the job can release the money to everyone.',
    disputed: 'The client objected. The money stays locked until both sides agree or Velo’s arbiter decides.',
    released: 'Everyone was paid in the same transaction.', refunded: 'The full amount went back to the client.',
  }[s];
  return (
    <>
      <p className="muted break">{offer?.title ?? `Job ${id}`}</p>
      <div aria-live="polite"><h1 className="shout">{HEAD}</h1><p className="lede">{job.shares.some((x) => !x.paid) && s === 'released' ? 'One share is waiting; see below.' : SUB}</p></div>
      {s === 'delivered' && !due && now > 0 && <p className="amount" role="timer">{countdown(left)}</p>}

      <dl className="sum">
        {job.shares.map((x, i) => (
          <div key={i}><dt className="break" title={x.to}>{name(i)}{me === x.to && ' (you)'}</dt>
            <dd><span className="mono">{fmt(x.amount)}</span> <span className={`badge ${x.paid ? 'paid' : 'pending'}`}>{s === 'refunded' ? 'Returned' : x.paid ? 'Paid' : s === 'released' ? 'Waiting' : 'Locked'}</span></dd></div>))}
        <div className="total"><dt>Total</dt><dd className="mono">{fmt(job.total)} USDC</dd></div>
      </dl>
      {s === 'released' && job.shares.some((x) => !x.paid) && <p className="notice">A waiting share belongs to an account that can’t hold USDC yet. Once it adds USDC, press “Send waiting share”. Nobody else can take it.</p>}

      <div className="actions" style={{ marginTop: 24 }}>
        {!me && !['refunded'].includes(s) && !(s === 'released' && job.shares.every((x) => x.paid)) && <button className="primary" disabled={busy} onClick={async () => { setError(''); try { setMe(await connect()); } catch (e) { setError(errMsg(e)); } }}>Connect wallet to act</button>}
        {role === 'lead' && s === 'funded' && !overdue && <button className="primary" disabled={busy} onClick={run('deliver', {}, `Mark this as delivered? The client then has ${span(Number(job.review_secs))} to object.`)}>I’ve delivered</button>}
        {me && due && <button className="primary" disabled={busy} onClick={run('release')}>Pay everyone now</button>}
        {role === 'client' && ['funded', 'delivered', 'disputed'].includes(s) && !due && <button className="primary" disabled={busy} onClick={run('approve', {}, `Pay ${fmt(job.total)} USDC now? This can’t be undone.`)}>{s === 'disputed' ? 'Drop objection and pay' : 'Approve and pay now'}</button>}
        {role === 'client' && s === 'delivered' && !due && <button disabled={busy} onClick={run('object', {}, 'Object to this delivery? The money stays locked until you agree or the arbiter decides.')}>Object</button>}
        {role === 'client' && overdue && <button disabled={busy} onClick={run('refund', { by: me })}>Take the money back</button>}
        {role === 'lead' && ['funded', 'delivered', 'disputed'].includes(s) && !due && <button className="link" disabled={busy} onClick={run('refund', { by: me }, 'Return the full amount to the client? Nobody on this job gets paid.')}>Return the money</button>}
        {me && s === 'released' && job.shares.map((x, i) => !x.paid && <button key={i} className="primary" disabled={busy} onClick={run('claim', { index: i })}>Send waiting share</button>)}
      </div>
      {busy && <p className="muted" role="status">Continue in Freighter, then wait a few seconds for Stellar.</p>}
      {me && !role && s === 'funded' && <p className="muted">{job.shares.some((x) => x.to === me) ? 'Your share is locked. ' : ''}{leadName} marks the job as delivered.</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <h2>Details</h2>
      {offer ? offer.details && <p className="break lines">{offer.details}</p> : <p className="notice">This link doesn’t carry the description the client signed, so only what’s on Stellar is shown. Ask for the full link.</p>}
      <p className="muted">{s === 'funded' ? `Deliver by ${when(new Date(Number(job.deliver_by) * 1000).toISOString())}. ` : ''}The client gets {span(Number(job.review_secs))} to object after delivery.</p>
      <div className="actions"><Copy text={url} label="Copy job link" /><span className="muted">Share it with everyone on the job.</span></div>
    </>
  );
}
