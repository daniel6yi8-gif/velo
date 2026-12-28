'use client';
import { createContext, useContext } from 'react';

export type Me = { id: string; email: string; name: string; tier: string; stellar_address: string | null; fee_bps: number; fee_fixed_usdc: string };
export const MeContext = createContext<{ me: Me; reload: () => Promise<void> } | null>(null);

/** The signed-in merchant. Only usable under /dashboard, whose layout loads it before rendering children. */
export function useMe() {
  const v = useContext(MeContext);
  if (!v) throw new Error('useMe outside dashboard');
  return v;
}
