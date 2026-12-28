'use client';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { api, errMsg } from '../../lib/api';
import { Me, MeContext } from '../../lib/me';
import { Logo } from '../../lib/ui';

const NAV = [['/dashboard', 'Invoices'], ['/dashboard/payouts', 'Payouts'], ['/dashboard/developers', 'Developers'], ['/dashboard/settings', 'Settings']];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const path = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');

  const reload = useCallback(async () => { setMe(await api<Me>('/me')); }, []);
  const start = useCallback(() => { setError(''); reload().catch((e) => setError(errMsg(e))); }, [reload]);
  useEffect(start, [start]);

  async function logout() {
    try { await api('/auth/logout', { method: 'POST' }); router.push('/login'); }
    catch (e) { alert(`You are still logged in. ${errMsg(e)}`); }
  }

  const current = (href: string) => (href === '/dashboard' ? path === href || path.startsWith('/dashboard/invoices') : path.startsWith(href));
  return (
    <>
      <header className="bar"><div>
        <Logo href="/dashboard" />
        <nav aria-label="Dashboard">{NAV.map(([href, label]) => <Link key={href} href={href} aria-current={current(href) ? 'page' : undefined}>{label}</Link>)}</nav>
        <span className="end"><button className="link" onClick={logout}>Log out</button></span>
      </div></header>
      <main className="wrap">
        {me ? <MeContext value={{ me, reload }}>{children}</MeContext>
          : error ? <><p className="error" role="alert">{error}</p><button onClick={start}>Try again</button></> : <p className="muted">Loading…</p>}
      </main>
    </>
  );
}
