'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { errMsg } from '../../../lib/api';
import { balances, giveBack, hire, lockDemo, step, type Cast } from '../../../lib/demo';
import { getJob, ledgerTime, STATUS, TEST_USDC_ISSUER, warm } from '../../../lib/jobs';
import { countdown, fmt } from '../../../lib/money';

type Line = { text: string; tx?: string; wait?: boolean };
type Stage = 'start' | 'running' | 'silence' | 'hold' | 'done' | 'stopped';

export default function Demo() {
  const [stage, setStage] = useState<Stage>('start');
  const [lines, setLines] = useState<Line[]>([]);
  const [money, setMoney] = useState<Awaited<ReturnType<typeof balances>>>(null);
  const [end, setEnd] = useState<{ head: string; text: string }>();
  const [left, setLeft] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [job, setJob] = useState<{ id: string; fragment: string } | null>(null);
  const cast = useRef<Cast | null>(null);
  const run = useRef(0); // a new run, or leaving the page, retires the old one
  useEffect(() => { warm(); return () => { run.current++; }; }, []);

  /** Shows a line while it happens, then marks it done with a link to the transaction. */
  async function line<T>(text: string, after: string, f: (sent: (h: string) => void) => Promise<T>): Promise<T> {
    let tx: string | undefined;
    setLines((l) => [...l, { text, wait: true }]);
    try { const r = await f((h) => { tx = h; }); setLines((l) => [...l.slice(0, -1), { text: after, tx }]); return r; }
    catch (e) { setLines((l) => l.slice(0, -1)); throw e; }
  }
  const shown = useRef('');
  /** Balances come from another server than contract results, so wait for them to move before showing them. */
  const look = async () => {
    for (let i = 0; i < 10 && cast.current; i++) {
      const b = await balances(cast.current), now = JSON.stringify(b);
      if (b && now !== shown.current) { shown.current = now; setMoney(b); return; }
      await new Promise((r) => setTimeout(r, 1000));
    }
  };
  const stop = (e: unknown) => { setError(errMsg(e)); setStage('stopped'); };

  async function start() {
    const mine = ++run.current, on = () => run.current === mine;
    shown.current = ''; setLines([]); setMoney(null); setEnd(undefined); setError(''); setJob(null); setLeft(null); setStage('running');
    try {
      const c = await line('Opening three test accounts…', 'A client, Ada and Sam each have a test account.', hire);
      if (!on()) return;
      cast.current = c; await look();
      const j = await line('The client is locking 250 USDC…', 'The client locked 250 USDC. Ada and Sam can start safely.', (s) => lockDemo(c, s));
      if (!on()) return;
      setJob(j); await look();
      await line('Ada is delivering…', 'Ada delivered. The client has one minute to object.', (s) => step(c.ada, 'deliver', j.id, s));
      if (!on()) return;
      setStage('silence');
      await silence(c, j.id, on);
    } catch (e) { if (on()) stop(e); }
  }

  async function silence(c: Cast, id: string, on: () => boolean) {
    const until = Number((await getJob(id))!.release_at), skew = (await ledgerTime()) * 1000 - Date.now();
    for (;;) {
      if (!on()) return;
      const ms = until * 1000 - Date.now() - skew;
      setLeft(Math.max(0, ms));
      if (ms <= 0) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    setStage('running');
    await line('The client said nothing. Paying everyone…', 'The client said nothing, so one transaction paid Ada and Sam.', async (s) => {
      for (let i = 0; ; i++) {
        try { return await step(c.sam, 'release', id, s); }
        catch (e) { if ((await getJob(id).catch(() => null))?.status === STATUS.indexOf('released')) return; if (i >= 4) throw e; await new Promise((r) => setTimeout(r, 4000)); } // the network's clock moves every few seconds
      }
    });
    if (!on()) return;
    await look();
    setEnd({ head: 'Paid.', text: 'No approval, no reminder, no invoice to chase.' }); setStage('done');
  }

  async function object() {
    const mine = ++run.current, on = () => run.current === mine; // stops the clock
    setStage('running'); setLeft(null);
    try {
      await line('The client is objecting…', 'The client objected in time. The money is on hold.', (s) => step(cast.current!.client, 'object', job!.id, s));
      if (on()) setStage('hold');
    } catch (e) { if (on()) stop(e); }
  }

  async function settle(pay: boolean) {
    const mine = ++run.current, on = () => run.current === mine, c = cast.current!;
    setStage('running');
    try {
      if (pay) await line('The client is dropping the objection…', 'The client dropped the objection. One transaction paid Ada and Sam.', (s) => step(c.client, 'approve', job!.id, s));
      else {
        await line('Ada agrees to return the money…', 'Ada agreed to return the money. Sam’s share is still safe until he agrees too.', (s) => giveBack(c.ada, job!.id, s));
        await line('Sam agrees too…', 'Sam agreed too, so everything went back to the client.', (s) => giveBack(c.sam, job!.id, s));
      }
      if (!on()) return;
      await look();
      setEnd(pay ? { head: 'Paid.', text: 'The objection is gone and everyone has their share.' } : { head: 'Returned.', text: 'It took everyone’s agreement. Ada couldn’t give away Sam’s share alone.' }); setStage('done');
    } catch (e) { if (on()) stop(e); }
  }

  if (!TEST_USDC_ISSUER) return <><h1>The demo isn’t set up here</h1><p>You can still <Link href="/job/new">create a job</Link>.</p></>;
  return (
    <>
      <div aria-live="polite">{end ? <><h1 className="shout">{end.head}</h1><p className="lede">{end.text}</p></> : <><h1 className="shout">Silence pays.</h1><p className="lede">Your client locks the money before you start. You deliver. If they go quiet, you and your whole team are paid anyway.</p></>}</div>
      {stage === 'start' && <>
        <button className="primary full" onClick={start}>Watch it happen live</button>
        <p className="muted center">About 90 seconds, on Stellar’s test network. No wallet needed, no real money.</p>
      </>}

      {money && <dl className="sum" aria-label="Test USDC in each account">
        <div><dt>Client</dt><dd className="mono">{fmt(money.client)}</dd></div>
        <div><dt>Ada, website</dt><dd className="mono">{fmt(money.ada)}</dd></div>
        <div><dt>Sam, logo</dt><dd className="mono">{fmt(money.sam)}</dd></div>
      </dl>}

      {lines.length > 0 && <ol className="steps live" aria-live="polite">
        {lines.map((l, i) => <li key={i} className={l.wait ? 'wait' : ''}><p>{l.text}{l.tx && <> <a href={`https://stellar.expert/explorer/testnet/tx/${l.tx}`} target="_blank" rel="noreferrer">See transaction</a></>}</p></li>)}
      </ol>}

      {stage === 'silence' && left !== null && <div className="card">
        <p className="muted">The client is saying nothing. Everyone is paid in</p>
        <p className="amount" role="timer">{countdown(left)}</p>
        {left > 15_000 ? <button onClick={object}>Be the client and object</button> : <p className="muted">Too late to object now: it would not arrive in time.</p>}
      </div>}
      {stage === 'hold' && <div className="card">
        <h3>How does it end?</h3>
        <p className="muted">Nobody can take the money alone. If the two sides can’t agree, an arbiter can divide it, and after 5 days without a decision it’s split evenly.</p>
        <div className="actions"><button className="primary" onClick={() => settle(true)}>Client drops it</button><button onClick={() => settle(false)}>Workers return it</button></div>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      {stage === 'stopped' && <button className="primary full" onClick={start}>Start again</button>}
      {stage === 'done' && <div className="actions" style={{ marginTop: 24 }}>
        <Link className="btn" href="/job/new">Create a real offer</Link>
        {job && <Link href={`/job/${job.id}#${job.fragment}`}>See this job’s page</Link>}
        <button className="link" onClick={start}>Run it again</button>
      </div>}

      {stage === 'start' && <>
        <h2>Why it works</h2>
        <ul className="plain">
          <li><strong>The money is there first.</strong> You see it locked before you do any work.</li>
          <li><strong>Doing nothing pays you.</strong> A client has to object in time, not remember to approve.</li>
          <li><strong>Everyone is paid together.</strong> Your subcontractors get their share in the same transaction as you.</li>
          <li><strong>Nobody holds the keys.</strong> A contract holds the money. Velo can’t take it or freeze it for good.</li>
        </ul>
        <p><Link href="/job/new">Create a real offer</Link></p>
      </>}
    </>
  );
}
