'use client';
import { useState } from 'react';
import { errMsg } from './api';
import { getTestMoney, TEST_USDC_ISSUER } from './jobs';
import { fmt } from './money';

const USUAL = 10_000_000_000n; // 1,000 USDC

/** Lets someone with an empty wallet try the prototype on their own. `need` is what the award costs. */
export function TestMoney({ need = 0n }: { need?: bigint }) {
  const amount = need > USUAL ? need : USUAL;
  const [state, setState] = useState<'' | 'busy' | 'done'>('');
  const [error, setError] = useState('');
  if (!TEST_USDC_ISSUER) return null;
  async function get() {
    setState('busy'); setError('');
    try { await getTestMoney(amount); setState('done'); } catch (e) { setError(errMsg(e)); setState(''); }
  }
  return (
    <div className="card">
      <h3>First time here?</h3>
      <p className="muted">Install the <a href="https://www.freighter.app" target="_blank" rel="noreferrer">Freighter wallet</a> and switch it to Test Net. Then get free test funds to try an award from start to finish.</p>
      <button type="button" disabled={state === 'busy'} onClick={get}>{state === 'busy' ? 'Continue in Freighter…' : `Get ${fmt(amount)} test USDC`}</button>
      {state === 'done' && <p role="status">Done. {fmt(amount)} test USDC is in your wallet.</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}
