'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, errMsg, txUrl, when } from '../../../lib/api';
import { useMe } from '../../../lib/me';
import { fmt } from '../../../lib/money';
import { Badge } from '../../../lib/ui';

type Settlement = { id: string; amount_usdc: string; destination: string; status: string; tx_hash: string | null; error: string | null; created_at: string };

function note(s: Settlement) {
  if (s.status === 'submitting') return 'Waiting for confirmation on Stellar.';
  if (s.status !== 'failed') return null;
  if (s.error?.includes('op_no_trust')) return 'Your payout account has no USDC trustline. Add it and we’ll try again in the next run.';
  if (s.error?.includes('op_no_destination')) return 'Your payout account doesn’t exist on Stellar yet. Fund it and we’ll try again in the next run.';
  return 'The money is back in your balance and will go out in the next run.';
}

export default function Payouts() {
  const { me } = useMe();
  const [s, setS] = useState<{ unsettled_usdc: string; data: Settlement[] } | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); api('/settlements').then(setS).catch((e) => setError(errMsg(e))); }, []);
  useEffect(load, [load]);

  return (
    <>
      <h1>Payouts</h1>
      {error && <p className="error" role="alert">{error} <button className="link" onClick={load}>Try again</button></p>}
      {!s ? !error && <p className="muted">Loading…</p> : (<>
        <div className="card">
          <div className="muted">Waiting to be paid out</div>
          <div className="mono" style={{ fontSize: 32, fontWeight: 600, letterSpacing: '-.04em' }}>{fmt(s.unsettled_usdc)} USDC</div>
          {me.stellar_address
            ? <p className="muted">Sent once a day to <span className="mono break">{me.stellar_address}</span>. Very small balances wait until they add up. <Link href="/dashboard/settings">Change address</Link></p>
            : <p>You haven’t set a payout address, so nothing can be sent. <Link href="/dashboard/settings">Set your address</Link></p>}
        </div>
        <h2>History</h2>
        {s.data.length ? (
          <div className="scroll"><table>
            <thead><tr><th>Date</th><th className="num">Amount</th><th>Status</th><th>Transaction</th></tr></thead>
            <tbody>{s.data.map((r) => (
              <tr key={r.id}><td>{when(r.created_at)}</td><td className="mono num">{fmt(r.amount_usdc)}</td><td><Badge status={r.status} />{note(r) && <p className="hint">{note(r)}</p>}</td>
                <td>{r.tx_hash && r.status !== 'failed' ? <a className="mono" href={txUrl(r.tx_hash)} target="_blank" rel="noreferrer">{r.tx_hash.slice(0, 10)}…</a> : 'None'}</td></tr>))}</tbody>
          </table></div>
        ) : <p className="muted">No payouts yet. The first one goes out in the daily run after an invoice is paid.</p>}
      </>)}
    </>
  );
}
