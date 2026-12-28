'use client';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { api, errMsg } from '../../lib/api';
import { AuthShell } from '../../lib/AuthForm';

export default function Reset() {
  const token = useRef('');
  const [state, setState] = useState<'loading' | 'form' | 'missing' | 'done'>('loading');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    token.current ||= new URLSearchParams(location.search).get('token') ?? '';
    setState(token.current ? 'form' : 'missing');
    if (token.current) window.history.replaceState(null, '', '/reset'); // keep the token out of browser history
  }, []);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('password') !== f.get('confirm')) return setError('The two passwords don’t match.');
    setBusy(true); setError('');
    try { await api('/auth/reset', { method: 'POST', json: { token: token.current, password: f.get('password') } }); setState('done'); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }

  if (state === 'loading') return <AuthShell title="Choose a new password"><p className="muted">Loading…</p></AuthShell>;
  if (state === 'missing') return <AuthShell title="This link is incomplete"><p>Open the full link from your email, or <Link href="/forgot">request a new one</Link>.</p></AuthShell>;
  if (state === 'done') return <AuthShell title="Password changed"><p role="status">You can now log in with your new password.</p><p><Link href="/login" className="btn">Log in</Link></p></AuthShell>;
  return (
    <AuthShell title="Choose a new password">
      <form method="post" onSubmit={submit}>
        <label htmlFor="password">New password</label>
        <input id="password" name="password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" aria-describedby="pw-h" />
        <p className="hint" id="pw-h">At least 12 characters.</p>
        <label htmlFor="confirm">Repeat new password</label>
        <input id="confirm" name="confirm" type="password" required minLength={12} maxLength={72} autoComplete="new-password" />
        {error && <p className="error" role="alert">{error} <Link href="/forgot">Request a new link</Link></p>}
        <button className="primary full" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      </form>
    </AuthShell>
  );
}
