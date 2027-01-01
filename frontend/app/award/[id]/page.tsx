'use client';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { errMsg, when } from '../../../lib/api';
import { Copy } from '../../../lib/Copy';
import { act, connect, fromHex, getJob, ledgerTime, overdue as closable, settleOverdue, STATUS, type Job } from '../../../lib/jobs';
import { TestMoney } from '../../../lib/TestMoney';
import { countdown, fmt } from '../../../lib/money';
import { decode, fingerprint, matches, span, type Offer } from '../../../lib/offer';

export default function AwardPage() {
  const { id } = useParams<{ id: string }>();
  const [job, setJob] = useState<Job | null | undefined>();
  const [offer, setOffer] = useState<Offer | null>(null);
  const [wrong, setWrong] = useState(false);
  const [me, setMe] = useState('');
  const [skew, setSkew] = useState<number | null>(null); // Stellar's clock minus this computer's
  const [tick, setTick] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');

  const load = useCallback(async () => {
    if (!/^[0-9a-f]{64}$/.test(id)) return setJob(null);
    try {
      const [j, t] = await Promise.all([getJob(id), ledgerTime()]);
      setSkew(t * 1000 - Date.now());
      setJob(j);
      // Show the description only if it is exactly what the sponsor signed.
      const same = j && (await fingerprint(location.hash)).every((b, i) => b === j.terms[i]);
      const o = decode(location.hash);
      setOffer(same ? o : null);
      setWrong(!!j && location.hash.length > 1 && !(same && o && matches(j, o)));
    } catch { setJob((old) => old); setError((e) => e || 'Can’t reach Stellar right now. Trying again.'); return; }
    setError((e) => (e.startsWith('Can’t reach') ? '' : e));
  }, [id]);
  useEffect(() => {
    setUrl(location.href); setTick(Date.now()); void load();
    const poll = setInterval(() => { if (!document.hidden) void load(); }, 5000), clock = setInterval(() => setTick(Date.now()), 1000);
    return () => { clearInterval(poll); clearInterval(clock); };
  }, [load]);

  // Silence pays without anyone pressing a button: an open page closes an overdue job by itself.
  const can = job && skew !== null ? closable(job, Math.floor((tick + skew) / 1000)) : null;
  const [auto, setAuto] = useState(0); // failed attempts; each waits longer than the last
  useEffect(() => {
    if (!can) return;
    const t = setTimeout(() => { settleOverdue(id).then(load, () => undefined).finally(() => setAuto((n) => n + 1)); }, auto ? Math.min(60_000, 4000 * 2 ** (auto - 1)) : Math.random() * 2500);
    return () => clearTimeout(t);
  }, [can, auto, id, load]);

  if (job === undefined) return <p className={error ? 'error' : 'muted'}>{error || 'Reading the award from Stellar…'}</p>;
  if (job === null) return <><h1>Award not found</h1><p>Check the link, or ask whoever sent it.</p></>;

  const s = STATUS[job.status];
  const now = skew === null ? 0 : tick + skew;
  const lead = job.shares[0].to;
  const left = Number(job.release_at) * 1000 - now;
  const overdue = s === 'funded' && now > Number(job.deliver_by) * 1000;
  const due = s === 'delivered' && left <= 0, stale = s === 'disputed' && now >= Number(job.split_at) * 1000;
  const name = (i: number) => (offer?.payees[i]?.address === job.shares[i].to && offer.payees[i].name) || `${job.shares[i].to.slice(0, 5)}…${job.shares[i].to.slice(-5)}`;
  const leadName = (offer?.payees[0].address === lead && offer.payees[0].name) || 'The teacher';
  const role = me === job.client ? 'client' : me === lead ? 'lead' : '';

  const mine = job.shares.some((x) => x.to === me);
  const agreed = job.shares.filter((x) => x.returns).length;
  const split = s === 'released' && job.back > 0n;
  const owed = job.shares.some((x) => !x.paid) && s === 'released', owedBack = job.back > 0n && !job.back_paid;
  const run = (method: Parameters<typeof act>[1], extra: Record<string, unknown> = {}, ask?: string) => async () => {
    if (ask && !confirm(ask)) return;
    setBusy(true); setError('');
    try { await act(me, method, { id: fromHex(id), ...extra }); await load(); } catch (e) { setError(errMsg(e)); await load(); } finally { setBusy(false); }
  };
  const HEAD = { funded: wrong ? 'Don’t start.' : 'Funded.', delivered: due ? 'Time’s up.' : 'Goal reached.', disputed: 'On hold.', released: split ? 'Split.' : 'Paid.', refunded: 'Returned.' }[s];
  const SUB = {
    funded: wrong ? 'What the sponsor locked doesn’t match this link. The amounts below are what is really locked. Sort it out with them first.' : !offer ? 'Money is locked. Check the terms with the full link before you start.' : overdue ? 'The date has passed without a confirmed result. The sponsor can take the money back.' : 'The money is locked. Class can start.',
    delivered: due ? 'The sponsor didn’t object. Paying everyone…' : 'Silence pays. Unless the sponsor objects before this reaches zero, the whole class is paid.',
    disputed: 'The sponsor objected. The money stays locked until the sponsor drops the objection, everyone being paid agrees to return it, or Velo’s arbiter decides. ' + (job.split_at > 0n ? `If nobody settles it by ${when(new Date(Number(job.split_at) * 1000).toISOString())}, it is split evenly.` : ''),
    released: split ? 'The money was divided between the class and the sponsor.' : 'Everyone was paid in the same transaction.', refunded: owedBack ? 'The full amount belongs to the sponsor again.' : 'The full amount went back to the sponsor.',
  }[s];
  return (
    <>
      <p className="muted break">{offer?.title ?? `Award ${id.slice(0, 8)}`}</p>
      <div aria-live="polite"><h1 className="shout">{HEAD}</h1><p className="lede">{owed ? 'Part of the money is waiting; see below.' : SUB}</p></div>
      {wrong && s !== 'funded' && <p className="notice"><strong>What the sponsor locked doesn’t match this link.</strong> The addresses and amounts below are the real ones.</p>}
      {s === 'delivered' && !due && now > 0 && <p className="amount" role="timer">{countdown(left)}</p>}

      <dl className="sum">
        {job.shares.map((x, i) => (
          <div key={i}><dt className="break" title={x.to}>{name(i)}{i === 0 && ' (teacher)'}{me === x.to && ' (you)'}</dt>
            <dd><span className="mono">{fmt(s === 'released' ? x.due : x.amount)}</span> <span className={`badge ${x.paid ? 'paid' : 'pending'}`}>{s === 'refunded' ? 'Returned' : x.paid ? (x.due > 0n ? 'Paid' : 'Nothing') : s === 'released' ? 'Waiting' : 'Locked'}</span></dd></div>))}
        {split && <div><dt>Back to the sponsor</dt><dd><span className="mono">{fmt(job.back)}</span> <span className={`badge ${job.back_paid ? 'paid' : 'pending'}`}>{job.back_paid ? 'Paid' : 'Waiting'}</span></dd></div>}
        <div className="total"><dt>Total</dt><dd className="mono">{fmt(job.total)} USDC</dd></div>
      </dl>
      {(owed || owedBack) && <p className="notice">A waiting amount belongs to an account that can’t hold USDC yet. Once it adds USDC, press “Send waiting money”. Nobody else can take it.</p>}
      {(owed || owedBack) && <TestMoney />}

      <div className="actions" style={{ marginTop: 24 }}>
        {!me && (['funded', 'delivered', 'disputed'].includes(s) || owed || owedBack) && <button className="primary" disabled={busy} onClick={async () => { setError(''); try { setMe(await connect()); } catch (e) { setError(errMsg(e)); } }}>Connect wallet to act</button>}
        {role === 'lead' && s === 'funded' && !overdue && <button className="primary" disabled={busy} onClick={run('deliver', {}, `Confirm that every student on this award reached the goal? The sponsor then has ${span(Number(job.review_secs))} to object.`)}>Everyone reached the goal</button>}
        {me && due && <button className="primary" disabled={busy} onClick={run('release')}>Pay everyone now</button>}
        {me && stale && <button className="primary" disabled={busy} onClick={run('split')}>Split it evenly now</button>}
        {role === 'client' && ['funded', 'delivered', 'disputed'].includes(s) && !due && <button className="primary" disabled={busy} onClick={run('approve', {}, `Pay ${fmt(job.total)} USDC now? This can’t be undone.`)}>{s === 'disputed' ? 'Drop objection and pay' : 'Approve and pay now'}</button>}
        {role === 'client' && s === 'delivered' && !due && <button disabled={busy} onClick={run('object', {}, 'Object to this result? The money stays locked until you drop the objection, everyone being paid agrees to return it, the arbiter decides, or 5 days pass, when it is split evenly.')}>Object</button>}
        {role === 'client' && overdue && <button disabled={busy} onClick={run('refund', { by: me })}>Take the money back</button>}
        {mine && ['funded', 'delivered', 'disputed'].includes(s) && !due && !job.shares.every((x) => x.to !== me || x.returns) && <button className="link" disabled={busy} onClick={run('refund', { by: me }, 'Agree to return the full amount to the sponsor? Once everyone being paid agrees, nobody on this award gets paid. You can change your mind until then.')}>Agree to return the money</button>}
        {mine && ['funded', 'delivered', 'disputed'].includes(s) && job.shares.some((x) => x.to === me && x.returns) && <button className="link" disabled={busy} onClick={run('keep_share', { by: me })}>Keep my share after all</button>}
        {me && s === 'released' && job.shares.map((x, i) => !x.paid && <button key={i} className="primary" disabled={busy} onClick={run('claim', { index: i })}>Send waiting money</button>)}
        {me && owedBack && <button className="primary" disabled={busy} onClick={run('claim_back')}>Send the sponsor’s money</button>}
      </div>
      {agreed > 0 && ['funded', 'delivered', 'disputed'].includes(s) && <p className="muted">{agreed} of {job.shares.length} agreed to return the money. It goes back only when everyone agrees.</p>}
      {busy && <p className="muted" role="status">Continue in Freighter, then wait a few seconds for Stellar.</p>}
      {me && !role && s === 'funded' && <p className="muted">{mine ? 'Your share is locked. ' : ''}{leadName} confirms when the class reaches the goal.</p>}
      {error && <p className="error" role="alert">{error}</p>}

      <h2>Details</h2>
      {offer ? offer.details && <p className="break lines">{offer.details}</p> : <p className="notice">This link doesn’t carry the description the sponsor signed, so only what’s on Stellar is shown. Ask for the full link.</p>}
      <p className="muted">{s === 'funded' ? `Results are due by ${when(new Date(Number(job.deliver_by) * 1000).toISOString())}. If ${leadName} hasn’t confirmed them by then, the sponsor can take everything back, including every student’s award. ` : ''}The sponsor gets {span(Number(job.review_secs))} to object after that.</p>
      <div className="actions"><Copy text={url} label="Copy award link" /><span className="muted">Share it with the whole class.</span></div>
    </>
  );
}
