import Link from 'next/link';
import { Logo, SiteFooter } from '../../lib/ui';
export const metadata = { title: 'Paid by default', robots: { index: false } };
export default function JobLayout({ children }: { children: React.ReactNode }) {
  return <><header className="site-head"><Logo href="/job/demo" /><nav aria-label="Main"><Link href="/job/demo">Live demo</Link><Link href="/job/new">New job</Link></nav></header><main className="pay job">{children}</main><SiteFooter /></>;
}
