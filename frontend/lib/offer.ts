import { toStroops } from './money.ts';

export type Payee = { name: string; address: string; amount: string };
/** Travels in the link's #fragment, which browsers never send to a server. payees[0] is the lead worker. */
export type Offer = { v: 1; title: string; details: string; payees: Payee[]; deliverBy: number; reviewSecs: number };

const isAddress = (a: unknown): a is string => typeof a === 'string' && /^G[A-Z2-7]{55}$/.test(a);

/** Why this offer can't be used, or null. Mirrors the contract's own rules, so people hear it before they sign. */
export function problem(o: Offer): string | null {
  if (!o.title.trim() || o.title.length > 120) return 'Give the job a title of up to 120 characters.';
  if (o.details.length > 2000) return 'Keep the description under 2,000 characters.';
  if (!o.payees.length || o.payees.length > 8) return 'A job pays between 1 and 8 people.';
  let total = 0n;
  for (const p of o.payees) {
    if (!isAddress(p.address)) return `${p.name || 'Each person'} needs a Stellar address that starts with G.`;
    let n: bigint;
    try { n = toStroops(p.amount); } catch { return `Check the amount for ${p.name || 'each person'}.`; }
    if (n <= 0n) return `The amount for ${p.name || 'each person'} must be above 0.`;
    total += n;
  }
  if (total > 10_000_000_000_000n) return 'A job can hold up to 1,000,000 USDC.';
  if (!Number.isSafeInteger(o.deliverBy) || !Number.isSafeInteger(o.reviewSecs) || o.reviewSecs < 60 || o.reviewSecs > 30 * 86400) return 'Check the dates.';
  return null;
}

export const total = (o: Offer) => o.payees.reduce((n, p) => n + toStroops(p.amount), 0n);

export function encode(o: Offer): string {
  let s = '';
  for (const b of new TextEncoder().encode(JSON.stringify(o))) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** null for anything that isn't a valid offer. The link is untrusted input. */
export function decode(fragment: string): Offer | null {
  try {
    const raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(fragment.replace(/^#/, '').replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))));
    if (raw?.v !== 1 || typeof raw.title !== 'string' || typeof raw.details !== 'string' || !Array.isArray(raw.payees)) return null;
    const o: Offer = { v: 1, title: raw.title, details: raw.details, deliverBy: raw.deliverBy, reviewSecs: raw.reviewSecs, payees: raw.payees.map((p: Payee) => ({ name: String(p?.name ?? '').slice(0, 60), address: p?.address, amount: String(p?.amount ?? '') })) };
    return problem(o) ? null : o;
  } catch { return null; }
}

type Locked = { shares: { to: string; amount: bigint }[]; deliver_by: bigint; review_secs: bigint };
/** The fingerprint alone proves nothing about money: a client can sign the right words and lock less, or pay someone else. */
export function matches(job: Locked, o: Offer): boolean {
  return job.shares.length === o.payees.length && job.deliver_by === BigInt(o.deliverBy) && job.review_secs === BigInt(o.reviewSecs)
    && o.payees.every((p, i) => job.shares[i].to === p.address && job.shares[i].amount === toStroops(p.amount));
}

/** What the client signs: a fingerprint of the exact link both sides saw. */
export async function fingerprint(fragment: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fragment.replace(/^#/, ''))));
}

export function span(secs: number): string {
  if (secs >= 86400) { const d = Math.round(secs / 86400); return d === 1 ? '1 day' : `${d} days`; }
  if (secs >= 3600) { const h = Math.round(secs / 3600); return h === 1 ? '1 hour' : `${h} hours`; }
  const m = Math.max(1, Math.round(secs / 60)); return m === 1 ? '1 minute' : `${m} minutes`;
}
