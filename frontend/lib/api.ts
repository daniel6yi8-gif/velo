// Same-origin: proxy.ts forwards /api/* to the API, so the session cookie is always first-party.
export const API = '/api';
export const NETWORK = process.env.NEXT_PUBLIC_STELLAR_NETWORK ?? 'testnet';
export const txUrl = (hash: string, network = NETWORK) =>
  `https://stellar.expert/explorer/${network === 'mainnet' ? 'public' : 'testnet'}/tx/${hash}`;

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/** Cookie auth: the API sets an httpOnly session cookie; we only ever send it back. */
export async function api<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(API + path, {
      ...rest,
      headers: json !== undefined ? { 'content-type': 'application/json', ...rest.headers } : rest.headers,
      body: json !== undefined ? JSON.stringify(json) : rest.body,
    });
  } catch { throw new ApiError(0, 'Could not reach Velo. Check your connection and try again.'); }
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Session ended mid-visit. Not for /auth/*, where a 401 means a wrong password.
    if (res.status === 401 && !path.startsWith('/auth/') && location.pathname.startsWith('/dashboard')) {
      location.assign(`/login?next=${encodeURIComponent(location.pathname)}`);
    }
    if (res.status === 429) throw new ApiError(429, 'Too many attempts. Wait a minute and try again.');
    const m = Array.isArray(body.message) ? body.message.join('; ') : body.message;
    throw new ApiError(res.status, (res.status !== 500 && m) || 'Something went wrong on our side. Try again in a moment.');
  }
  return body as T;
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
