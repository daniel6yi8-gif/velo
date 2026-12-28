'use client';
import { getAddress, isConnected, requestAccess, signTransaction } from '@stellar/freighter-api';
import { useParams } from 'next/navigation';
import { QRCodeSVG } from 'qrcode.react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { API, api, ApiError, errMsg, txUrl, when } from '../../../lib/api';
import { Copy } from '../../../lib/Copy';
import { countdown, fmt, toStroops } from '../../../lib/money';
import { Logo } from '../../../lib/ui';

type Invoice = {
  id: string; merchant_name: string; description: string; amount_usdc: string; fee_usdc: string; gross_usdc: string;
  received_usdc: string; remaining_usdc: string; expires_at: string; paid_at: string | null;
  status: string; tx_hash: string | null; network: 'testnet' | 'mainnet'; network_passphrase: string;
  pay: { destination: string; amount: string; asset_code: string; asset_issuer: string; memo: string; sep7: string };
};

const HORIZON = { testnet: 'https://horizon-testnet.stellar.org', mainnet: 'https://horizon.stellar.org' };
const NO_WALLET = 'no-wallet';

/** Sign in the browser and submit straight to Horizon. Returns once the outcome is known or can no longer be known. */
async function payWithFreighter(inv: Invoice) {
  if (!(await isConnected()).isConnected) throw new Error(NO_WALLET);
  const access = await requestAccess();
  if (access.error) throw new Error('Freighter didn’t share your address. Unlock it and approve the request.');
  const { address, error } = await getAddress();
  if (error || !address) throw new Error('Freighter didn’t share your address. Unlock it and try again.');
  const { xdr } = await api<{ xdr: string }>(`/public/invoices/${inv.id}/prepare-tx?payer=${address}`);
  const signed = await signTransaction(xdr, { networkPassphrase: inv.network_passphrase, address });
  if (signed.error) throw new Error('The payment wasn’t signed, so nothing was sent.');

  let res: Response;
  try { res = await fetch(`${HORIZON[inv.network]}/transactions`, { method: 'POST', body: new URLSearchParams({ tx: signed.signedTxXdr }) }); }
  catch { return; } // signed and possibly sent: treat as sent, never invite a second payment
  if (res.ok || res.status >= 500 || res.status === 408) return; // accepted, or it may still land on the ledger
  if (res.status !== 400) throw new Error('Stellar’s server is busy, so nothing was sent. Wait a minute and try again.');
  const codes = (await res.json().catch(() => null))?.extras?.result_codes;
  const ops: string[] = codes?.operations ?? [];
  throw new Error(ops.includes('op_underfunded') ? 'This account doesn’t have enough USDC.'
    : ops.includes('op_src_no_trust') || ops.includes('op_no_trust') ? 'This account doesn’t hold this USDC. Add the asset in your wallet first.'
    : codes?.transaction === 'tx_insufficient_balance' ? 'This account doesn’t have enough XLM for the network fee.'
    : 'Stellar rejected the payment, so nothing was sent. Try again.');
}

export default function Checkout() {
  const { id } = useParams<{ id: string }>();
  const [inv, setInv] = useState<Invoice | null>(null);
  const [missing, setMissing] = useState(false);
  const [live, setLive] = useState(true);
  const [embedded, setEmbedded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(0);
  const seen = useRef('');

  const load = useCallback(async () => {
    try {
      const i = await api<Invoice>(`/public/invoices/${id}`);
      const key = `${i.status}|${i.received_usdc}`;
      if (seen.current && seen.current.split('|')[1] !== i.received_usdc) setSent(false); // our payment, or someone's, was counted
      seen.current = key;
      setInv(i); setError('');
    } catch (e) {
      if (e instanceof ApiError && (e.status === 404 || e.status === 400)) setMissing(true); else setError(errMsg(e));
    }
  }, [id]);

  useEffect(() => { setEmbedded(new URLSearchParams(location.search).get('embedded') === 'true'); void load(); }, [load]);

  const ready = !!inv;
  const settled = inv?.status === 'paid';
  useEffect(() => {
    if (!ready || settled) return;
    let es: EventSource;
    let retry: ReturnType<typeof setTimeout>;
    const open = () => {
      es = new EventSource(`${API}/public/invoices/${id}/events`);
      es.onmessage = (m) => {
        setLive(true);
        const s = JSON.parse(m.data);
        if (`${s.status}|${s.received_usdc}` !== seen.current) void load();
      };
      es.onerror = () => {
        setLive(false);
        // A dropped stream reconnects by itself; an HTTP error closes it for good, so reopen and re-read.
        if (es.readyState === EventSource.CLOSED) retry = setTimeout(() => { void load(); open(); }, 5000);
      };
    };
    open();
    return () => { clearTimeout(retry); es.close(); };
  }, [ready, settled, id, load]);

  useEffect(() => {
    if (inv?.status !== 'pending') return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [inv?.status]);

  useEffect(() => {
    if (!embedded || !settled || !document.referrer) return;
    window.parent.postMessage({ type: 'VELO_PAID', invoiceId: id, txHash: inv?.tx_hash }, new URL(document.referrer).origin);
  }, [embedded, settled, id, inv?.tx_hash]);

  async function pay() {
    if (!inv) return;
    setBusy(true); setError('');
    try { await payWithFreighter(inv); setSent(true); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }

  if (missing) return <main className="pay"><h1>Invoice not found</h1><p>Check the link, or ask whoever sent it for a new one.</p></main>;
  if (!inv) return <main className="pay">{error ? <><p className="error" role="alert">{error}</p><button onClick={load}>Try again</button></> : <p className="muted">Loading invoice…</p>}</main>;

  const s = inv.status;
  const received = toStroops(inv.received_usdc);
  const partial = received > 0n && s !== 'paid';
  const left = now ? new Date(inv.expires_at).getTime() - now : null;
  const open = s === 'pending'; // the server decides; the payer's clock may be wrong and only drives the countdown
  const confirming = sent && (open || s === 'expired'); // a payment in flight still counts after expiry
  return (
    <>
      {!embedded && <header className="bar"><div><Logo /></div></header>}
      <main className="pay">
        <div className="muted">{inv.merchant_name}</div>
        <h1 className="break" style={{ fontSize: 22 }}>{inv.description || 'Invoice'}</h1>
        <p className="amount">{fmt(s === 'pending' ? inv.remaining_usdc : inv.gross_usdc)} <small>USDC{partial && s === 'pending' && ' left to pay'}</small></p>
        <p className="muted">{fmt(inv.amount_usdc)} + {fmt(inv.fee_usdc)} fee{partial && ` = ${fmt(inv.gross_usdc)} total`}</p>

        <div aria-live="polite">
          {s === 'paid' && (
            <div className="card">
              <div className="check" aria-hidden>✓</div>
              <h2 className="center" style={{ marginTop: 16 }}>Paid</h2>
              <dl className="sum">
                <div><dt>Paid to</dt><dd>{inv.merchant_name}</dd></div>
                <div><dt>Amount</dt><dd className="mono">{fmt(received > 0n ? received : inv.gross_usdc)} USDC</dd></div>
                {inv.paid_at && <div><dt>Date</dt><dd>{when(inv.paid_at)}</dd></div>}
                {inv.tx_hash && <div><dt>Transaction</dt><dd><a className="mono" href={txUrl(inv.tx_hash, inv.network)} target="_blank" rel="noreferrer">{inv.tx_hash.slice(0, 12)}…</a></dd></div>}
              </dl>
              <p className="center no-print"><button className="link" onClick={() => window.print()}>Print receipt</button></p>
            </div>)}
          {partial && s === 'pending' && <p className="notice"><strong>{fmt(received)} USDC received.</strong> Pay the remaining {fmt(inv.remaining_usdc)} to complete this invoice.</p>}
          {!open && !confirming && s !== 'paid' && (
            <div className="card"><h3>This invoice {s === 'cancelled' ? 'was cancelled' : 'has expired'}</h3>
              <p>Don’t send a payment. Ask {inv.merchant_name} for a new link.</p>
              {partial && <p>{fmt(received)} USDC was already received for it. Ask {inv.merchant_name} about that payment.</p>}
            </div>)}
          {confirming && <p className="notice"><strong>Payment sent.</strong> Waiting for Stellar to confirm it. Don’t pay again; this page will update.</p>}
        </div>

        {open && (
          <>
            <div className="status-line"><span>{live ? 'Waiting for payment' : 'Reconnecting…'}</span>{left !== null && left > 0 && <span>Expires in <span className="mono" role="timer">{countdown(left)}</span></span>}</div>
            {!sent && (<>
              <button className="primary full" style={{ marginTop: 0 }} onClick={pay} disabled={busy}>{busy ? 'Continue in Freighter…' : 'Pay with Freighter'}</button>
              {error && (error === NO_WALLET
                ? <p className="notice" role="alert">Freighter isn’t installed in this browser. <a href="https://www.freighter.app" target="_blank" rel="noreferrer">Get Freighter</a>, or scan the code below with another Stellar wallet.</p>
                : <p className="error" role="alert">{error}</p>)}
              <div className="card center qr">
                <QRCodeSVG value={inv.pay.sep7} size={220} marginSize={2} fgColor="#0D0D0D" level="M" title="Payment QR code" />
                <p className="muted">Scan with a Stellar wallet on your phone</p>
                <a href={inv.pay.sep7}>Open in a wallet on this device</a>
              </div>
              <details>
                <summary>Pay manually</summary>
                <p className="notice"><strong>Include the memo.</strong> Without it, your payment can’t be matched to this invoice.</p>
                <dl className="sum">
                  <div><dt>Amount</dt><dd><span className="mono">{inv.pay.amount} {inv.pay.asset_code}</span> <Copy text={inv.pay.amount} /></dd></div>
                  <div><dt>Memo (ID)</dt><dd><span className="mono">{inv.pay.memo}</span> <Copy text={inv.pay.memo} /></dd></div>
                  <div><dt>Send to</dt><dd className="break"><span className="mono">{inv.pay.destination}</span> <Copy text={inv.pay.destination} /></dd></div>
                  <div><dt>{inv.pay.asset_code} issuer</dt><dd className="break"><span className="mono">{inv.pay.asset_issuer}</span> <Copy text={inv.pay.asset_issuer} /></dd></div>
                </dl>
              </details>
            </>)}
          </>)}
        {inv.network === 'testnet' && <p className="muted center">Testnet only. Do not send real USDC.</p>}
      </main>
    </>
  );
}
