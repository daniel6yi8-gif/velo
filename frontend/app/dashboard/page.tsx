'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errMsg, when } from '../../lib/api';
import { useMe } from '../../lib/me';
import { bpsToPercent, fmt, quote } from '../../lib/money';
import { Badge } from '../../lib/ui';

type Invoice = { id: string; description: string; amount_usdc: string; gross_usdc: string; status: string; created_at: string };

export default function Dashboard() {
  const router = useRouter();
  const { me } = useMe();
  const [rows, setRows] = useState<Invoice[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [status, setStatus] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState('');
  const [listError, setListError] = useState('');
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const wanted = useRef(''); // ignore a slow response for a filter the user already left

  const load = useCallback(async (after: string | null) => {
    wanted.current = status; setListError(''); setMore(true);
    try {
      const q = new URLSearchParams({ limit: '20', ...(status && { status }), ...(after && { cursor: after }) });
      const r = await api<{ data: Invoice[]; next_cursor: string | null }>(`/invoices?${q}`);
      if (wanted.current !== status) return;
      setRows((prev) => (after ? [...(prev ?? []), ...r.data] : r.data));
      setCursor(r.next_cursor);
    } catch (e) { setListError(errMsg(e)); } finally { setMore(false); }
  }, [status]);
  useEffect(() => { void load(null); }, [load]);

  const q = quote(amount, me.fee_bps, me.fee_fixed_usdc);

  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (!q) return setError('Enter an amount above 0 and up to 1,000,000, with at most 7 decimals.');
    setBusy(true); setError('');
    try {
      const inv = await api('/invoices', { method: 'POST', json: { amount_usdc: amount.trim(), description: String(f.get('description')).trim(), expires_in_minutes: Number(f.get('expires')) } });
      router.push(`/dashboard/invoices/${inv.id}`);
    } catch (err) { setError(errMsg(err)); setBusy(false); }
  }

  const none = rows?.length === 0 && !status;
  return (
    <>
      <h1>Invoices</h1>
      {rows && (none || !me.stellar_address) && (
        <section className="card" aria-label="Getting started">
          <h3>{none ? `Welcome, ${me.name}` : 'Finish setting up'}</h3>
          <ul className="todo">
            <li className={me.stellar_address ? 'done' : ''}><span>{me.stellar_address ? '✓ Payout address set' : 'Set a payout address, so Velo knows where to send your money'}</span>{!me.stellar_address && <Link href="/dashboard/settings">Set address</Link>}</li>
            <li className={none ? '' : 'done'}><span>{none ? 'Create your first invoice below' : '✓ First invoice created'}</span></li>
            {none && <li><span>Pay it yourself with test USDC to see the whole flow</span><Link href="/docs#payer">How to</Link></li>}
          </ul>
        </section>
      )}
      <form className="card" onSubmit={create}>
        <h3>New invoice</h3>
        <div className="fields">
          <div><label htmlFor="amount">Amount (USDC)</label><input id="amount" className="mono" required inputMode="decimal" autoComplete="off" placeholder="25.00" value={amount} onChange={(e) => setAmount(e.target.value)} aria-describedby="quote" /></div>
          <div className="wide"><label htmlFor="desc">Description</label><input id="desc" name="description" maxLength={500} placeholder="Spring term, maths. Shown to the payer" /></div>
          <div><label htmlFor="exp">Expires in</label>
            <select id="exp" name="expires" defaultValue="1440"><option value="60">1 hour</option><option value="1440">1 day</option><option value="4320">3 days</option><option value="10080">7 days</option></select></div>
          <button className="primary" disabled={busy}>{busy ? 'Creating…' : 'Create invoice'}</button>
        </div>
        <p className="hint" id="quote" style={{ marginTop: 12 }}>
          {q ? <>Payer pays <strong className="mono">{fmt(q.gross)}</strong> ({fmt(q.fee)} fee). You receive <strong className="mono">{fmt(q.net)}</strong>.</>
            : <>The payer covers the fee: {bpsToPercent(me.fee_bps)}% + {fmt(me.fee_fixed_usdc)} USDC.</>}
        </p>
        {error && <p className="error" role="alert">{error}</p>}
      </form>

      {!none && (
        <div className="totop"><h2>History</h2>
          <div className="filter"><label htmlFor="status">Status</label>
            <select id="status" value={status} onChange={(e) => { setRows(null); setStatus(e.target.value); }}>
              <option value="">All</option><option value="pending">Pending</option><option value="paid">Paid</option><option value="expired">Expired</option><option value="cancelled">Cancelled</option>
            </select></div></div>)}
      {listError ? <p className="error" role="alert">{listError} <button className="link" onClick={() => load(null)}>Try again</button></p>
        : !rows ? <p className="muted">Loading…</p>
        : rows.length === 0 ? status && <p className="muted">No {status} invoices.</p> : (
          <table>
            <thead><tr><th>Invoice</th><th className="num">You receive</th><th className="num hide-s">Payer pays</th><th>Status</th><th className="hide-s">Created</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td className="break"><Link href={`/dashboard/invoices/${r.id}`}>{r.description || 'No description'}</Link></td>
                <td className="mono num">{fmt(r.amount_usdc)}</td>
                <td className="mono num hide-s">{fmt(r.gross_usdc)}</td>
                <td><Badge status={r.status} /></td>
                <td className="hide-s">{when(r.created_at)}</td>
              </tr>))}</tbody>
          </table>)}
      {cursor && rows && <p><button disabled={more} onClick={() => load(cursor)}>Load more</button></p>}
    </>
  );
}
