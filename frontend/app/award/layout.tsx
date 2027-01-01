import Link from 'next/link';
import { Logo, SiteFooter } from '../../lib/ui';
export const metadata = { title: 'Study pays', robots: { index: false } };
export default function JobLayout({ children }: { children: React.ReactNode }) {
  return <><header className="site-head"><Logo href="/award/demo" /><nav aria-label="Main"><Link href="/award/demo">Live demo</Link><Link href="/award/new">New award</Link></nav></header><main className="pay job">{children}</main><SiteFooter /></>;
}
