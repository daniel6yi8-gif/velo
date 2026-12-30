import { Logo, SiteFooter } from '../../lib/ui';
export const metadata = { title: 'Paid by default', robots: { index: false } };
export default function JobLayout({ children }: { children: React.ReactNode }) {
  return <><header className="site-head"><Logo href="/job/new" /></header><main className="pay job">{children}</main><SiteFooter /></>;
}
