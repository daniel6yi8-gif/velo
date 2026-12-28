'use client';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, errMsg, txUrl, when } from '../../../../lib/api';
import { Copy } from '../../../../lib/Copy';
import { fmt, toStroops } from '../../../../lib/money';
import { Badge } from '../../../../lib/ui';

type Payment = { payer_address: string; amount_usdc: string; stellar_tx_hash: string; outcome: string; created_at: string };
type Invoice = {
  id: string; description: string; amount_usdc: string; fee_usdc: string; gross_usdc: string; status: string; expires_at: string; paid_at: string | null; created_at: string;
  received_usdc: string; remaining_usdc: string; payments: Payment[]; payment_url: string;
};
const OUTCOME: Record<string, string> = { paid: 'Completed the invoice', underpaid: 'Partial payment', late: 'Arrived after the invoice closed' };

export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const [inv, setInv] = useState<Invoice | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try { setInv(await api<Invoice>(`/invoices/${id}`)); setError(''); }
    catch (e) { if (e instanceof ApiError && (e.status === 404 || e.status === 400)) setMissing(true); else setError(errMsg(e)); }
  }, [id]);
  useEffect(() => { void load(); }, [load]);

  const pending = inv?.status === 'pending';
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => { if (!document.hidden) void load(); }, 5000);
    return () => clearInterval(t);
  }, [pending, load]);

  async function cancel() {
    setBusy(true); setError('');
    try { await api(`/invoices/${id}/cancel`, { method: 'POST' }); await load(); } catch (e) { setError(errMsg(e)); await load(); } finally { setBusy(false); setConfirming(false); }
  }

  const back = <p><Link href="/dashboard">← All invoices</Link></p>;
  if (missing) return <>{back}<h1>Invoice not found</h1><p className="muted">It may belong to a different account.</p></>;
  if (!inv) return <>{back}{error ? <p className="error" role="alert">{error} <button className="link" onClick={load}>Try again</button></p> : <p className="muted">Loading…</p>}</>;

  const received = toStroops(inv.received_usdc), gross = toStroops(inv.gross_usdc);
  const partial = received > 0n && received < gross && inv.status !== 'paid';
  const over = inv.status === 'paid' && received > gross;
  const late = inv.payments.some((p) => p.outcome === 'late');
  return (
    <>
      {back}
      <h1 className="break">{inv.description || 'Invoice'}</h1>
      <p role="status"><Badge status={inv.status} /> <span className="muted">{inv.status === 'paid' && inv.paid_at ? when(inv.paid_at) : pending ? `Expires ${when(inv.expires_at)}` : `Created ${when(inv.created_at)}`}</span></p>
      {error && <p className="error" role="alert">{error}</p>}

      {pending && (
        <div className="card">
          <h3>Share this payment link</h3>
          <p className="mono break">{inv.payment_url}</p>
          <div className="actions"><Copy text={inv.payment_url} label="Copy link" className="primary" /><a href={inv.payment_url} target="_blank" rel="noreferrer">Open checkout</a></div>
        </div>)}
      {partial && <p className="notice"><strong>Partly paid.</strong> {fmt(received)} of {fmt(gross)} USDC has arrived. {pending ? `The same link now asks for the remaining ${fmt(inv.remaining_usdc)}.` : 'It isn’t in your payout balance, because the invoice was never paid in full. It is not refunded automatically.'}</p>}
      {over && <p className="notice"><strong>{fmt(received - gross)} USDC extra received.</strong> You are credited the invoice amount. The extra is recorded, but it isn’t refunded or paid out automatically.</p>}
      {late && <p className="notice"><strong>A payment arrived after this invoice closed.</strong> It isn’t in your payout balance and is not refunded automatically. Check with the payer.</p>}

      <h2>Amount</h2>
      <dl className="sum stack">
        <div><dt>You receive</dt><dd className="mono">{fmt(inv.amount_usdc)}</dd></div>
        <div><dt>Fee, paid by the payer</dt><dd className="mono">{fmt(inv.fee_usdc)}</dd></div>
        <div className="total"><dt>Payer pays</dt><dd className="mono">{fmt(inv.gross_usdc)} USDC</dd></div>
      </dl>

      <h2>Payments</h2>
      {inv.payments.length ? (
        <div className="scroll"><table>
          <thead><tr><th>Received</th><th className="num">Amount</th><th>Result</th><th>From</th><th>Transaction</th></tr></thead>
          <tbody>{inv.payments.map((p, i) => (
            <tr key={i}><td>{when(p.created_at)}</td><td className="mono num">{fmt(p.amount_usdc)}</td><td>{OUTCOME[p.outcome] ?? p.outcome}</td>
              <td className="mono" title={p.payer_address}>{p.payer_address.slice(0, 5)}…{p.payer_address.slice(-5)}</td>
              <td><a className="mono" href={txUrl(p.stellar_tx_hash)} target="_blank" rel="noreferrer">{p.stellar_tx_hash.slice(0, 10)}…</a></td></tr>))}</tbody>
        </table></div>
      ) : <p className="muted">{pending ? 'None yet. This page updates by itself when a payment arrives.' : 'None.'}</p>}

      {pending && (<>
        <h2>Cancel</h2>
        {confirming ? (
          <div className="card" role="group" aria-label="Confirm cancellation">
            <p>Cancel this invoice? The link stops accepting payments, and this can’t be undone.{partial && ` The ${fmt(received)} USDC already received will not be refunded automatically.`}</p>
            <div className="actions"><button className="primary" autoFocus disabled={busy} onClick={cancel}>{busy ? 'Cancelling…' : 'Cancel invoice'}</button><button disabled={busy} onClick={() => setConfirming(false)}>Keep it</button></div>
          </div>
        ) : <button onClick={() => setConfirming(true)}>Cancel invoice…</button>}
      </>)}
    </>
  );
}
