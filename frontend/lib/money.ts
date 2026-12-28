// Mirrors backend/src/lib/money.ts. Stroops (1e-7 USDC) as BigInt, never floats.
const SCALE = 10_000_000n;

export function toStroops(s: string): bigint {
  const m = /^(\d{1,12})(?:\.(\d{1,7}))?$/.exec(s.trim());
  if (!m) throw new Error(`invalid amount: ${s}`);
  return BigInt(m[1]) * SCALE + BigInt((m[2] ?? '').padEnd(7, '0'));
}

/** "1234.5000000" -> "1,234.50": at least two decimals, never hides a non-zero digit. */
export function fmt(amount: string | bigint): string {
  const n = typeof amount === 'bigint' ? amount : toStroops(amount);
  const whole = (n / SCALE).toString().replace(/\B(?=(\d{3})+$)/g, ',');
  return `${whole}.${(n % SCALE).toString().padStart(7, '0').replace(/0{1,5}$/, '')}`;
}

export const MAX_INVOICE = 1_000_000n * SCALE;

/** Fee preview. Returns null when the API would reject the amount. */
export function quote(amount: string, feeBps: number, feeFixed: string) {
  if (!/^\d{1,7}(\.\d{1,7})?$/.test(amount.trim())) return null;
  const net = toStroops(amount);
  if (net <= 0n || net > MAX_INVOICE) return null;
  const fee = (net * BigInt(feeBps) + 5000n) / 10000n + toStroops(feeFixed);
  return { net, fee, gross: net + fee };
}

/** 50 -> "0.5" */
export const bpsToPercent = (bps: number) => `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, '0')}`.replace(/\.?0+$/, '');

/** Milliseconds -> "2d 3h", "1h 04m", "4:09". */
export function countdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  if (s >= 86400) return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${two(Math.floor((s % 3600) / 60))}m`;
  return `${Math.floor(s / 60)}:${two(s % 60)}`;
}
