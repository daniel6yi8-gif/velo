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
      const c = await line('Opening four test accounts…', 'A sponsor, Ada the teacher, and two students, Sam and Zoe, each have a test account.', hire);
      if (!on()) return;
      cast.current = c; await look();
      const j = await line('The sponsor is locking 250 USDC…', 'The sponsor locked 250 USDC. Class can start.', (s) => lockDemo(c, s));
      if (!on()) return;
      setJob(j); await look();
      await line('Ada is confirming the results…', 'Ada confirmed that Sam and Zoe passed. The sponsor has one minute to object.', (s) => step(c.ada, 'deliver', j.id, s));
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
    await line('The sponsor said nothing. Paying everyone…', 'The sponsor said nothing, so one transaction paid Sam, Zoe and Ada.', async (s) => {
      for (let i = 0; ; i++) {
        try { return await step(c.sam, 'release', id, s); }
        catch (e) { if ((await getJob(id).catch(() => null))?.status === STATUS.indexOf('released')) return; if (i >= 4) throw e; await new Promise((r) => setTimeout(r, 4000)); } // the network's clock moves every few seconds
      }
    });
    if (!on()) return;
    await look();
    setEnd({ head: 'Paid.', text: 'They passed, so they’re paid. Nobody had to chase the sponsor.' }); setStage('done');
  }

  async function object() {
    const mine = ++run.current, on = () => run.current === mine; // stops the clock
    setStage('running'); setLeft(null);
    try {
      await line('The sponsor is objecting…', 'The sponsor objected in time. The money is on hold.', (s) => step(cast.current!.sponsor, 'object', job!.id, s));
      if (on()) setStage('hold');
    } catch (e) { if (on()) stop(e); }
  }

  async function settle(pay: boolean) {
    const mine = ++run.current, on = () => run.current === mine, c = cast.current!;
    setStage('running');
    try {
      if (pay) await line('The sponsor is dropping the objection…', 'The sponsor dropped the objection. One transaction paid Sam, Zoe and Ada.', (s) => step(c.sponsor, 'approve', job!.id, s));
      else {
        await line('Ada agrees to return the money…', 'Ada agreed to return the money. Sam’s and Zoe’s awards are still safe unless they agree too.', (s) => giveBack(c.ada, job!.id, s));
        await line('Sam agrees too…', 'Sam agreed too. Zoe’s award still holds everything in place.', (s) => giveBack(c.sam, job!.id, s));
        await line('Zoe agrees too…', 'Zoe agreed, so everything went back to the sponsor.', (s) => giveBack(c.zoe, job!.id, s));
      }
      if (!on()) return;
      await look();
      setEnd(pay ? { head: 'Paid.', text: 'The objection is gone. The students have their awards and Ada has the teaching fee.' } : { head: 'Returned.', text: 'It took everyone’s agreement. A teacher can’t give away a student’s award.' }); setStage('done');
    } catch (e) { if (on()) stop(e); }
  }

  if (!TEST_USDC_ISSUER) return <><h1>The demo isn’t set up here</h1><p>You can still <Link href="/award/new">create an award</Link>.</p></>;
  return (
    <>
      <div aria-live="polite">{end ? <><h1 className="shout">{end.head}</h1><p className="lede">{end.text}</p></> : <><h1 className="shout">Study <mark>pays.</mark></h1><p className="lede">Your scholarship is locked before class starts. Reach the goal and you’re paid, even if the sponsor goes quiet.</p></>}</div>
      {stage === 'start' && <>
        <button className="primary full" onClick={start}>Watch it happen live</button>
        <p className="muted center">About 90 seconds. Free to try with test funds, no wallet needed.</p>
      </>}

      {money && <dl className="sum" aria-label="Test USDC in each account">
        <div><dt>Sponsor</dt><dd className="mono">{fmt(money.sponsor)}</dd></div>
        <div><dt>Sam, student</dt><dd className="mono">{fmt(money.sam)}</dd></div>
        <div><dt>Zoe, student</dt><dd className="mono">{fmt(money.zoe)}</dd></div>
        <div><dt>Ada, teacher</dt><dd className="mono">{fmt(money.ada)}</dd></div>
      </dl>}

      {lines.length > 0 && <ol className="steps live" aria-live="polite">
        {lines.map((l, i) => <li key={i} className={l.wait ? 'wait' : ''}><p>{l.text}{l.tx && <> <a href={`https://stellar.expert/explorer/testnet/tx/${l.tx}`} target="_blank" rel="noreferrer">See transaction</a></>}</p></li>)}
      </ol>}

      {stage === 'silence' && left !== null && <div className="card">
        <p className="muted">The sponsor is saying nothing. The class is paid in</p>
        <p className="amount" role="timer">{countdown(left)}</p>
        {left > 15_000 ? <button onClick={object}>Be the sponsor and object</button> : <p className="muted">Too late to object now: it would not arrive in time.</p>}
      </div>}
      {stage === 'hold' && <div className="card">
        <h3>How does it end?</h3>
        <p className="muted">Nobody can take the money alone. If the two sides can’t agree, an arbiter can divide it, and after 5 days without a decision it’s split evenly.</p>
        <div className="actions"><button className="primary" onClick={() => settle(true)}>Sponsor drops it</button><button onClick={() => settle(false)}>Class returns it</button></div>
      </div>}
      {error && <p className="error" role="alert">{error}</p>}
      {stage === 'stopped' && <button className="primary full" onClick={start}>Start again</button>}
      {stage === 'done' && <div className="actions" style={{ marginTop: 24 }}>
        <Link className="btn" href="/award/new">Create an award</Link>
        {job && <Link href={`/award/${job.id}#${job.fragment}`}>See this award’s page</Link>}
        <button className="link" onClick={start}>Run it again</button>
      </div>}

      {stage === 'start' && <>
        <h2>Why it works</h2>
        <ul className="plain">
          <li><strong>The money is there first.</strong> You see your award locked before you commit to the course.</li>
          <li><strong>Your teacher confirms, silence pays.</strong> The sponsor has to object in time, not remember to approve.</li>
          <li><strong>The whole class is paid together.</strong> Up to seven students and their teacher, in one transaction.</li>
          <li><strong>Nobody holds the keys.</strong> A contract holds the money. Velo can’t take it or freeze it for good.</li>
        </ul>
        <h2>For sponsors: fund results, not promises</h2>
        <ul className="plain">
          <li><strong>Pay for a class that finishes.</strong> If the teacher doesn’t confirm the goal in time, you can take it all back.</li>
          <li><strong>Fund a whole class once.</strong> No list of transfers to approve, and no one chasing you afterwards.</li>
          <li><strong>See where it went.</strong> Every amount and every payment is on a public record you can show your board or your donors.</li>
        </ul>
        <h2>Free for students</h2>
        <p>Students will never pay to receive an award. When Velo launches, sponsors will pay a small fee, and only when the class is paid. The preview is free for everyone.</p>
        <p><Link href="/award/new">Teachers: create an award for your class</Link></p>
      </>}
    </>
  );
}
