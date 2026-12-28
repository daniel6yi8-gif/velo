import Link from 'next/link';

export const Logo = ({ href = '/' }: { href?: string }) => (
  <Link href={href} className="logo">
    <svg width="20" height="20" viewBox="0 0 32 32" aria-hidden><path d="M5 8l9 17h4L27 5" fill="none" stroke="#E8593C" strokeWidth="5" /></svg>
    Velo
  </Link>
);

const LABEL: Record<string, string> = { pending: 'Pending', paid: 'Paid', expired: 'Expired', cancelled: 'Cancelled', submitting: 'Processing', completed: 'Completed', failed: 'Failed', delivered: 'Delivered', dead: 'Gave up' };
export const Badge = ({ status }: { status: string }) => <span className={`badge ${status}`}>{LABEL[status] ?? status}</span>;

export function SiteHeader() {
  return (
    <header className="site-head">
      <Logo />
      <nav aria-label="Main">
        <Link href="/docs">Docs</Link>
        <Link href="/login">Log in</Link>
        <Link href="/register" className="btn small hide-s">Create account</Link>
      </nav>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="site-foot">
      <span>Velo runs on Stellar testnet. No real money moves.</span>
      <nav aria-label="Footer"><Link href="/docs">Docs</Link><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link></nav>
    </footer>
  );
}

export function Legal({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main className="wrap prose">
        <p className="notice"><strong>Draft, pending legal review.</strong> This text covers the testnet preview only and has not been reviewed by a lawyer.</p>
        <h1>{title}</h1>
        {children}
      </main>
      <SiteFooter />
    </>
  );
}
