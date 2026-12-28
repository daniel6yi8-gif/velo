'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, ApiError, errMsg } from './api';
import { Logo } from './ui';

export function AuthShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="auth">
      <Logo />
      <h1>{title}</h1>
      {children}
    </main>
  );
}

export function AuthForm({ mode }: { mode: 'login' | 'register' }) {
  const router = useRouter();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const login = mode === 'login';

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const json = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true); setError('');
    try {
      await api(`/auth/${mode}`, { method: 'POST', json });
      const next = new URLSearchParams(location.search).get('next');
      router.push(next && /^\/dashboard(\/|$)/.test(next) ? next : '/dashboard');
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'That email and password don’t match an account.'
        : err instanceof ApiError && err.status === 409 ? 'That email already has an account. Log in instead.' : errMsg(err));
      setBusy(false);
    }
  }

  return (
    <AuthShell title={login ? 'Log in' : 'Create your account'}>
      {!login && <p className="muted">Free while Velo is on testnet. You need an email and a password, nothing else.</p>}
      {/* method=post so a submit before hydration can never put the password in the URL */}
      <form method="post" onSubmit={submit}>
        {!login && (<><label htmlFor="name">Business name</label><input id="name" name="name" required maxLength={120} autoComplete="organization" aria-describedby="name-h" /><p className="hint" id="name-h">Payers see this on the checkout page.</p></>)}
        <label htmlFor="email">Email</label>
        <input id="email" name="email" type="email" required maxLength={254} autoComplete="email" />
        <label htmlFor="password">Password</label>
        <input id="password" name="password" type="password" required minLength={12} maxLength={login ? 200 : 72} autoComplete={login ? 'current-password' : 'new-password'} aria-describedby={login ? undefined : 'pw-h'} />
        {login ? <p className="hint"><Link href="/forgot">Forgot your password?</Link></p> : <p className="hint" id="pw-h">At least 12 characters.</p>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary full" disabled={busy}>{busy ? 'One moment…' : login ? 'Log in' : 'Create account'}</button>
      </form>
      {login ? <p className="muted">New to Velo? <Link href="/register">Create an account</Link></p> : (
        <><p className="muted">By creating an account you accept the <Link href="/terms">draft terms</Link> and <Link href="/privacy">privacy notice</Link>.</p>
          <p className="muted">Already have an account? <Link href="/login">Log in</Link></p></>)}
    </AuthShell>
  );
}
