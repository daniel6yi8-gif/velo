'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api, errMsg } from '../../lib/api';
import { AuthShell } from '../../lib/AuthForm';

export default function Forgot() {
  const [sentTo, setSentTo] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get('email'));
    setBusy(true); setError('');
    try { await api('/auth/forgot', { method: 'POST', json: { email } }); setSentTo(email); }
    catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  }

  if (sentTo) return (
    <AuthShell title="Check your email">
      <p role="status">If <strong>{sentTo}</strong> has an account, a reset link is on its way. Look in spam if it doesn’t arrive in a few minutes.</p>
      <p><Link href="/login">Back to log in</Link></p>
    </AuthShell>
  );
  return (
    <AuthShell title="Reset your password">
      <p className="muted">Enter the email you signed up with and we’ll send you a link.</p>
      <form method="post" onSubmit={submit}>
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" required maxLength={254} autoComplete="email" />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
      </form>
      <p className="muted"><Link href="/login">Back to log in</Link></p>
    </AuthShell>
  );
}
