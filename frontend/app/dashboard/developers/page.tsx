'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { api, errMsg, when } from '../../../lib/api';
import { Copy } from '../../../lib/Copy';
import { Badge } from '../../../lib/ui';

type Key = { id: string; prefix: string; name: string; last_used_at: string | null };
type Hook = { id: string; url: string };
type Delivery = { id: number; event_type: string; status: string; attempts: number; response_status: number | null; last_error: string | null; created_at: string };

export default function Developers() {
  const [keys, setKeys] = useState<Key[] | null>(null);
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [deliveries, setDeliveries] = useState<Record<string, Delivery[] | undefined>>({});
  const [secret, setSecret] = useState<{ kind: 'key' | 'hook'; value: string } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => { const [k, h] = await Promise.all([api<Key[]>('/api-keys'), api<Hook[]>('/webhooks')]); setKeys(k); setHooks(h); }, []);
  const run = useCallback(async (fn: () => Promise<unknown>) => { setError(''); setBusy(true); try { await fn(); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); } }, []);
  useEffect(() => { void run(load); }, [run, load]);

  const showDeliveries = async (id: string) => { const d = await api<Delivery[]>(`/webhooks/${id}/deliveries`); setDeliveries((p) => ({ ...p, [id]: d })); };
  const submit = (fn: (f: FormData) => Promise<void>) => (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    void run(async () => { await fn(new FormData(form)); form.reset(); await load(); });
  };
  const reveal = (kind: 'key' | 'hook') => secret?.kind === kind && (
    <div className="notice" role="status">
      <strong>{kind === 'key' ? 'Your new API key' : 'Your webhook signing secret'}.</strong> Copy it now; you won’t see it again.
      <p className="mono break">{secret.value}</p>
      <div className="actions"><Copy text={secret.value} className="primary" /><button onClick={() => setSecret(null)}>I’ve saved it</button></div>
    </div>);

  return (
    <>
      <h1>Developers</h1>
      <p className="muted">Create invoices from your server and get told when they’re paid. <Link href="/docs#api">Read the quickstart</Link></p>
      {error && <p className="error" role="alert">{error}</p>}

      <h2>API keys</h2>
      {reveal('key')}
      <form className="stack" onSubmit={submit(async (f) => { const k = await api('/api-keys', { method: 'POST', json: { name: String(f.get('name')).trim() } }); setSecret({ kind: 'key', value: k.key }); })}>
        <label htmlFor="kname">Key name</label><input id="kname" name="name" required maxLength={80} placeholder="School system" />
        <button className="primary" disabled={busy}>Create key</button>
      </form>
      {keys && (keys.length ? (
        <table style={{ marginTop: 24 }}>
          <thead><tr><th>Name</th><th>Starts with</th><th className="hide-s">Last used</th><th><span className="hide-s">Action</span></th></tr></thead>
          <tbody>{keys.map((k) => (
            <tr key={k.id}><td className="break">{k.name}</td><td className="mono">{k.prefix}…</td><td className="hide-s">{k.last_used_at ? when(k.last_used_at) : 'Never'}</td>
              <td><button className="link" disabled={busy} aria-label={`Revoke ${k.name}`} onClick={() => { if (confirm(`Revoke “${k.name}”? Anything using it stops working immediately.`)) void run(async () => { await api(`/api-keys/${k.id}`, { method: 'DELETE' }); await load(); }); }}>Revoke</button></td></tr>))}</tbody>
        </table>
      ) : <p className="muted">No keys yet.</p>)}

      <h2>Webhooks</h2>
      <p className="muted">Velo sends a signed <code>invoice.paid</code> event to each endpoint.</p>
      {reveal('hook')}
      <form className="stack" onSubmit={submit(async (f) => { const h = await api('/webhooks', { method: 'POST', json: { url: String(f.get('url')).trim() } }); setSecret({ kind: 'hook', value: h.secret }); })}>
        <label htmlFor="hurl">Endpoint URL</label><input id="hurl" name="url" type="url" required maxLength={2000} placeholder="https://example.com/velo" />
        <button className="primary" disabled={busy}>Add endpoint</button>
      </form>
      {keys && !hooks.length && <p className="muted">No endpoints yet.</p>}
      {hooks.map((h) => {
        const d = deliveries[h.id];
        return (
          <div className="card" key={h.id}>
            <p className="mono break">{h.url}</p>
            <div className="actions">
              <button className="link" disabled={busy} onClick={() => run(() => showDeliveries(h.id))}>{d ? 'Refresh deliveries' : 'Show deliveries'}</button>
              <button className="link" disabled={busy} onClick={() => { if (confirm(`Remove ${h.url}? It will stop receiving events.`)) void run(async () => { await api(`/webhooks/${h.id}`, { method: 'DELETE' }); await load(); }); }}>Remove</button>
            </div>
            {d && (d.length ? (
              <div className="scroll"><table>
                <thead><tr><th>Sent</th><th>Event</th><th>Status</th><th>Attempts</th><th>Response</th><th></th></tr></thead>
                <tbody>{d.map((x) => (
                  <tr key={x.id}><td>{when(x.created_at)}</td><td className="mono">{x.event_type}</td><td><Badge status={x.status} /></td><td>{x.attempts}</td><td>{x.last_error ?? x.response_status ?? 'None yet'}</td>
                    <td>{x.status !== 'delivered' && <button className="link" disabled={busy} onClick={() => run(async () => { await api(`/webhooks/deliveries/${x.id}/retry`, { method: 'POST' }); await showDeliveries(h.id); })}>Retry now</button>}</td></tr>))}</tbody>
              </table></div>
            ) : <p className="muted">Nothing sent yet.</p>)}
          </div>);
      })}
    </>
  );
}
