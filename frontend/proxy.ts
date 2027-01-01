import { NextRequest, NextResponse } from 'next/server';

const DEV = process.env.NODE_ENV === 'development';

/** Browser -> same-origin /api/* -> API. Read at request time so one build runs in any environment. */
function toApi(req: NextRequest) {
  const url = new URL(process.env.API_URL || 'http://localhost:3001');
  // Assign the path rather than resolving it: `new URL('//evil.example', base)` would change the host.
  url.pathname = url.pathname.replace(/\/$/, '') + req.nextUrl.pathname.slice('/api'.length);
  url.search = req.nextUrl.search;
  // Headers pass through unchanged, including the x-forwarded-for that Next or the platform edge set.
  return NextResponse.rewrite(url);
}

function csp(nonce: string, framable: boolean) {
  return [
    `default-src 'self'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${DEV ? ` 'unsafe-eval'` : ''}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data:`,
    `font-src 'self'`,
    `connect-src 'self' https://horizon-testnet.stellar.org https://horizon.stellar.org https://soroban-testnet.stellar.org https://friendbot.stellar.org${DEV ? ' ws:' : ''}`,
    `object-src 'none'`,
    `base-uri 'none'`,
    `form-action 'self'`,
    `frame-ancestors ${framable ? '*' : `'none'`}`, // merchants may embed checkout, nothing else
  ].join('; ');
}

export function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  // A deployment without the API: everything that needs an account leads to the prototype instead of failing.
  if (process.env.PROTOTYPE_ONLY === '1' && !/^\/(award\/|keeper$|docs$|terms$|privacy$|robots\.txt$)/.test(path)) {
    return path.startsWith('/api') ? new NextResponse(null, { status: 404 }) : NextResponse.redirect(new URL('/award/demo', process.env.SITE_URL || req.url));
  }
  if (path === '/api' || path.startsWith('/api/')) return toApi(req);

  // UX redirect only; the API enforces auth on every request.
  if ((path === '/dashboard' || path.startsWith('/dashboard/')) && !req.cookies.has('velo_session')) {
    const login = new URL('/login', req.url);
    if (path !== '/dashboard') login.searchParams.set('next', path);
    return NextResponse.redirect(login);
  }

  const policy = csp(btoa(crypto.randomUUID()), path.startsWith('/pay/'));
  const headers = new Headers(req.headers);
  headers.set('content-security-policy', policy); // Next reads the nonce from here and stamps its scripts
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('content-security-policy', policy);
  return res;
}

export const config = { matcher: ['/((?!_next/static|_next/image|icon.svg|opengraph-image).*)'] };
