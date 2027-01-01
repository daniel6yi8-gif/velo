import { toStroops } from './money.ts';

export type Payee = { name: string; address: string; amount: string };
/** Travels in the link's #fragment, which browsers never send to a server. payees[0] is the teacher, who confirms the result (the contract's "lead"). */
export type Offer = { v: 3; id: string; expires: number; title: string; details: string; payees: Payee[]; deliverSecs: number; reviewSecs: number };

/** Checks the address's built-in checksum too, so a typo is caught here and not at payment. */
function isAddress(a: unknown): a is string {
  if (typeof a !== 'string' || !/^G[A-Z2-7]{55}$/.test(a)) return false;
  let bits = 0, held = 0, crc = 0;
  const bytes: number[] = [];
  for (const c of a) {
    held = ((held << 5) | 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c)) & 0xfff; bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((held >> bits) & 255); }
  }
  for (const b of bytes.slice(0, 33)) { crc ^= b << 8; for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff; }
  return bytes[33] === (crc & 255) && bytes[34] === crc >> 8;
}
const within = (n: unknown, max: number) => Number.isSafeInteger(n) && (n as number) >= 60 && (n as number) <= max;

/** Why this offer can't be used, or null. Mirrors the contract's own rules, so people hear it before they sign. */
export function problem(o: Offer): string | null {
  if (!o.title.trim() || o.title.length > 120) return 'Give the course or goal a title of up to 120 characters.';
  if (o.details.length > 2000) return 'Keep the description under 2,000 characters.';
  if (!o.payees.length || o.payees.length > 8) return 'An award pays up to 8 people, the teacher included.';
  let total = 0n;
  for (const p of o.payees) {
    if (!isAddress(p.address)) return `${p.name || 'Each person'} needs a valid Stellar address. It starts with G; check it for typos.`;
    let n: bigint;
    try { n = toStroops(p.amount); } catch { return `Check the amount for ${p.name || 'each person'}.`; }
    if (n <= 0n) return `The amount for ${p.name || 'each person'} must be above 0.`;
    total += n;
  }
  if (total > 10_000_000_000_000n) return 'An award can hold up to 1,000,000 USDC.';
  if (!Number.isSafeInteger(o.expires) || o.expires <= 0 || o.expires > 8_000_000_000) return 'Check the dates.';
  if (!within(o.deliverSecs, 365 * 86400) || !within(o.reviewSecs, 5 * 86400)) return 'Check the dates.';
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
    if (raw?.v !== 3 || typeof raw.id !== 'string' || typeof raw.title !== 'string' || typeof raw.details !== 'string' || !Array.isArray(raw.payees)) return null;
    const o: Offer = { v: 3, id: raw.id, expires: raw.expires, title: raw.title, details: raw.details, deliverSecs: raw.deliverSecs, reviewSecs: raw.reviewSecs, payees: raw.payees.map((p: Payee) => ({ name: String(p?.name ?? '').slice(0, 60), address: p?.address, amount: String(p?.amount ?? '') })) };
    return problem(o) ? null : o;
  } catch { return null; }
}

type Locked = { shares: { to: string; amount: bigint }[]; deliver_secs: bigint; review_secs: bigint };
/** The fingerprint alone proves nothing about money: a sponsor can sign the right words and lock less, or pay someone else. */
export function matches(job: Locked, o: Offer): boolean {
  return job.shares.length === o.payees.length && job.deliver_secs === BigInt(o.deliverSecs) && job.review_secs === BigInt(o.reviewSecs)
    && o.payees.every((p, i) => job.shares[i].to === p.address && job.shares[i].amount === toStroops(p.amount));
}

/** What the sponsor signs: a fingerprint of the exact link both sides saw. */
export async function fingerprint(fragment: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(fragment.replace(/^#/, ''))));
}

/** Exact, never rounded: people decide how long they have from this. */
export function span(secs: number): string {
  const out: string[] = [];
  for (const [size, unit] of [[86400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']] as const) {
    const n = Math.floor(secs / size); secs %= size;
    if (n) out.push(`${n} ${unit}${n === 1 ? '' : 's'}`);
  }
  return out.join(' ') || '0 seconds';
}
