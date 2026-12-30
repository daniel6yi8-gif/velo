import { SiteFooter, SiteHeader } from '../../lib/ui';
export const metadata = { title: 'Paid by default', robots: { index: false } };
export default function JobLayout({ children }: { children: React.ReactNode }) {
  return <><SiteHeader /><main className="pay job">{children}</main><SiteFooter /></>;
}
