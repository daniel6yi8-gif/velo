/** Where to go after login. Dot segments are resolved BEFORE the check: "/dashboard/..//evil.example" must not leave the site. */
export function safeNext(next: string | null, origin: string): string {
  try {
    const u = new URL(next ?? '', origin);
    if (u.origin === origin && /^\/dashboard(\/|$)/.test(u.pathname)) return u.pathname + u.search;
  } catch { /* not a URL */ }
  return '/dashboard';
}
