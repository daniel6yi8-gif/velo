import type { Metadata, Viewport } from 'next';
import { connection } from 'next/server';
import './globals.css';

export function generateMetadata(): Metadata {
  const description = 'Create an invoice, share the link, and get paid in USDC on Stellar. Testnet preview.';
  return {
    metadataBase: new URL(process.env.SITE_URL || 'http://localhost:3000'),
    title: { default: 'Velo: get paid in USDC', template: '%s · Velo' },
    description,
    openGraph: { type: 'website', siteName: 'Velo', title: 'Send a link. Get paid in USDC.', description },
    twitter: { card: 'summary_large_image' },
  };
}
export const viewport: Viewport = { themeColor: '#0D0D0D' };

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await connection(); // render per request: the CSP nonce can't be stamped into prerendered HTML
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
