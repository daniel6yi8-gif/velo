import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import './globals.css';

export function generateMetadata(): Metadata {
  const description = 'Scholarships locked before class starts and paid when students reach the goal, even if the sponsor goes quiet. Testnet preview.';
  return {
    metadataBase: new URL(process.env.SITE_URL || 'http://localhost:3000'),
    title: { default: 'Velo: study pays', template: '%s · Velo' },
    description,
    openGraph: { type: 'website', siteName: 'Velo', title: 'Study pays.', description },
    twitter: { card: 'summary_large_image' },
  };
}
export const viewport: Viewport = { themeColor: '#10241C' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection(); // render per request: the CSP nonce can't be stamped into prerendered HTML
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
