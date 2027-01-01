import type { NextConfig } from 'next';

const noindex = { key: 'X-Robots-Tag', value: 'noindex, nofollow' };

// The Content-Security-Policy is set in proxy.ts because it carries a per-request nonce.
const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: __dirname,
  poweredByHeader: false,
  // Links sent before the move to schools. Browsers carry the #fragment, which holds the offer, across the redirect.
  async redirects() { return [{ source: '/job/:path*', destination: '/award/:path*', permanent: false }]; },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
        ],
      },
      { source: '/((?!pay/).*)', headers: [{ key: 'X-Frame-Options', value: 'DENY' }] },
      { source: '/pay/:path*', headers: [noindex] },
      { source: '/dashboard/:path*', headers: [noindex] },
      { source: '/reset', headers: [noindex, { key: 'Referrer-Policy', value: 'no-referrer' }] }, // URL holds a token
    ];
  },
};
export default config;
