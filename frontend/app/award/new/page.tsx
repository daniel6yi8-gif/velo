'use client';
import Link from 'next/link';
import { useState } from 'react';
import { errMsg } from '../../../lib/api';
import { Copy } from '../../../lib/Copy';
import { connect } from '../../../lib/jobs';
import { fmt, toStroops } from '../../../lib/money';
import { encode, problem, type Offer, type Payee } from '../../../lib/offer';

export default function NewAward() {
  const [people, setPeople] = useState<Payee[]>([{ name: '', address: '', amount: '' }, { name: '', address: '', amount: '' }]);
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  const edit = (i: number, k: keyof Payee, v: string) => { setLink(''); setPeople((p) => p.map((x, j) => (j === i ? { ...x, [k]: v } : x))); };
  let sum: bigint | null = 0n;
  try { for (const p of people) sum += p.amount ? toStroops(p.amount) : 0n; } catch { sum = null; }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const offer: Offer = {
      v: 3, expires: Math.floor(Date.now() / 1000) + 14 * 86400, id: Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join(''), title: String(f.get('title')).trim(), details: String(f.get('details')).trim(),
      payees: people.map((p) => ({ name: p.name.trim(), address: p.address.trim(), amount: p.amount.trim() })),
      deliverSecs: Number(f.get('days')) * 86400, reviewSecs: Number(f.get('review')),
    };
    const bad = problem(offer);
    setError(bad ?? ''); setLink(bad ? '' : `${location.origin}/award/offer#${encode(offer)}`);
  }

  return (
    <>
      <h1>Fund your class before it starts</h1>
      <p>For teachers and tutors. Send a sponsor one link, and they lock the full amount. When your students reach the goal you confirm it, and everyone is paid unless the sponsor objects. <Link href="/award/demo">Watch it happen live</Link></p>
      <form onSubmit={submit} onInput={() => setLink('')}>
        <label htmlFor="title">Course or goal</label><input id="title" name="title" required maxLength={120} placeholder="Maths exam prep, spring term" />
        <label htmlFor="details">What students must do to earn it</label><textarea id="details" name="details" maxLength={2000} rows={3} placeholder="Attend 10 of 12 lessons and score 60% or more on the final test" />
        <h2>Who gets paid</h2>
        <p className="hint">Everyone is paid in the same moment. Students can see their award is locked, and you can’t give it away. It’s all or nothing: confirm only if every student listed reached the goal. If you don’t confirm in time, the sponsor can take everything back.</p>
        <p className="hint">Use first names or initials, never grades. Anyone with the link can read them. This preview is for adults: don’t add anyone under 18.</p>
        {people.map((p, i) => (
          <fieldset key={i} className="person">
            <legend>{i ? `Student ${i}` : 'You, the teacher'}</legend>
            <div className="two">
              <div><label htmlFor={`n${i}`}>Name</label><input id={`n${i}`} required maxLength={60} value={p.name} onChange={(e) => edit(i, 'name', e.target.value)} /></div>
              <div><label htmlFor={`a${i}`}>{i ? 'Award (USDC)' : 'Your teaching fee (USDC)'}</label><input id={`a${i}`} className="mono" required inputMode="decimal" placeholder={i ? '100.00' : '50.00'} value={p.amount} onChange={(e) => edit(i, 'amount', e.target.value)} /></div>
            </div>
            <label htmlFor={`g${i}`}>Stellar address</label>
            <input id={`g${i}`} className="mono" required placeholder="G…" autoComplete="off" spellCheck={false} value={p.address} onChange={(e) => edit(i, 'address', e.target.value)} />
            {i === 0
              ? <button type="button" className="link" onClick={async () => { setError(''); try { edit(0, 'address', await connect()); } catch (e) { setError(errMsg(e)); } }}>Use my Freighter address</button>
              : people.length > 2 && <button type="button" className="link" onClick={() => { setLink(''); setPeople(people.filter((_, j) => j !== i)); }}>Remove</button>}
          </fieldset>))}
        {people.length < 8 && <button type="button" onClick={() => { setLink(''); setPeople([...people, { name: '', address: '', amount: '' }]); }}>Add a student</button>}
        <h2>Timing</h2>
        <div className="two">
          <div><label htmlFor="days">Confirm within (once funded)</label><select id="days" name="days" defaultValue="90"><option value="7">7 days</option><option value="30">30 days</option><option value="60">60 days</option><option value="90">90 days</option><option value="120">120 days</option></select></div>
          <div><label htmlFor="review">Sponsor can object for</label><select id="review" name="review" defaultValue="432000"><option value="60">1 minute (for testing)</option><option value="259200">3 days</option><option value="432000">5 days</option></select></div>
        </div>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary full">{sum ? `Create link for ${fmt(sum)} USDC` : 'Create link'}</button>
      </form>
      {link && (
        <div className="card" role="status">
          <h3>Send this to your sponsor</h3>
          <p className="muted">Don’t promise students anything yet. The link works for 14 days. Once the sponsor locks the money, they get an award page to share with you and the class.</p>
          <p className="mono break clip" data-link={link}>{link}</p>
          <div className="actions"><Copy text={link} label="Copy link" className="primary" /><a href={link} target="_blank" rel="noreferrer">See what they’ll see</a></div>
        </div>)}
    </>
  );
}
