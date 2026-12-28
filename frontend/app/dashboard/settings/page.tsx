'use client';
import { useState } from 'react';
import { api, ApiError, errMsg } from '../../../lib/api';
import { useMe } from '../../../lib/me';

/** One form = one request with its own busy, error and saved state. */
function Form({ submit, saved, button, children }: { submit: (f: FormData) => Promise<unknown>; saved: string; button: string; children: React.ReactNode }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form method="post" className="stack" onSubmit={async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      setBusy(true); setMsg(null);
      try {
        await submit(new FormData(form));
        form.querySelectorAll<HTMLInputElement>('input[type=password]').forEach((i) => { i.value = ''; });
        setMsg({ ok: true, text: saved });
      } catch (err) { setMsg({ ok: false, text: errMsg(err) }); } finally { setBusy(false); }
    }}>
      {children}
      {msg && <p className={msg.ok ? '' : 'error'} role={msg.ok ? 'status' : 'alert'}>{msg.ok && '✓ '}{msg.text}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Saving…' : button}</button>
    </form>
  );
}

const wrongPassword = (e: unknown): never => {
  throw e instanceof ApiError && e.status === 403 ? new Error('That isn’t your current password.') : e;
};

export default function Settings() {
  const { me, reload } = useMe();
  return (
    <>
      <h1>Settings</h1>
      <p className="muted">Logged in as {me.email}</p>

      <h2>Payout address</h2>
      <p className="muted">Your daily payout goes to this Stellar account. It must exist on testnet and have a USDC trustline.</p>
      <Form button="Save address" saved="Payout address saved." submit={async (f) => {
        const addr = String(f.get('stellar_address')).trim() || null;
        if (addr === me.stellar_address) throw new Error('That is already your payout address.');
        await api('/me', { method: 'PATCH', json: { stellar_address: addr, current_password: f.get('current_password') } }).catch(wrongPassword);
        await reload();
      }}>
        <label htmlFor="addr">Stellar address</label>
        <input id="addr" name="stellar_address" className="mono" defaultValue={me.stellar_address ?? ''} placeholder="G…" autoComplete="off" spellCheck={false} />
        <label htmlFor="addr-pw">Current password</label>
        <input id="addr-pw" name="current_password" type="password" required autoComplete="current-password" aria-describedby="addr-h" />
        <p className="hint" id="addr-h">We ask because this decides where your money goes.</p>
      </Form>

      <h2>Business name</h2>
      <Form button="Save name" saved="Business name saved." submit={async (f) => { await api('/me', { method: 'PATCH', json: { name: f.get('name') } }); await reload(); }}>
        <label htmlFor="name">Shown to payers at checkout</label>
        <input id="name" name="name" required maxLength={120} defaultValue={me.name} autoComplete="organization" />
      </Form>

      <h2>Password</h2>
      <Form button="Change password" saved="Password changed. Other devices have been logged out." submit={(f) => api('/auth/password', { method: 'POST', json: { current_password: f.get('current_password'), new_password: f.get('new_password') } }).catch(wrongPassword)}>
        <label htmlFor="cur">Current password</label>
        <input id="cur" name="current_password" type="password" required autoComplete="current-password" />
        <label htmlFor="new">New password</label>
        <input id="new" name="new_password" type="password" required minLength={12} maxLength={72} autoComplete="new-password" aria-describedby="new-h" />
        <p className="hint" id="new-h">At least 12 characters. This logs out your other devices.</p>
      </Form>
    </>
  );
}
