import { act, Declined, fromHex, openAccount, seen, TEST_USDC_ISSUER, toHex, useKey } from './jobs';
import { toStroops } from './money';
import { encode, fingerprint, type Offer } from './offer';

const HORIZON = 'https://horizon-testnet.stellar.org';
const PASSPHRASE = 'Test SDF Network ; September 2015';
export type Cast = { sponsor: string; ada: string; sam: string; zoe: string };

/** Four brand-new testnet accounts, set up in one transaction. Their keys exist only in this tab. */
export async function hire(onSent: (hash: string) => void): Promise<Cast> {
  const { Asset, Horizon, Keypair, Operation, TransactionBuilder } = await import('@stellar/stellar-sdk');
  const [sponsor, ada, sam, zoe] = [Keypair.random(), Keypair.random(), Keypair.random(), Keypair.random()];
  const horizon = new Horizon.Server(HORIZON), usdc = new Asset('USDC', TEST_USDC_ISSUER);
  await openAccount(sponsor.publicKey());
  try {
    const tx = new TransactionBuilder(await horizon.loadAccount(sponsor.publicKey()), { fee: '10000', networkPassphrase: PASSPHRASE })
      .addOperation(Operation.createAccount({ destination: ada.publicKey(), startingBalance: '20' }))
      .addOperation(Operation.createAccount({ destination: sam.publicKey(), startingBalance: '20' }))
      .addOperation(Operation.createAccount({ destination: zoe.publicKey(), startingBalance: '20' }))
      .addOperation(Operation.changeTrust({ asset: usdc }))
      .addOperation(Operation.changeTrust({ asset: usdc, source: ada.publicKey() }))
      .addOperation(Operation.changeTrust({ asset: usdc, source: sam.publicKey() }))
      .addOperation(Operation.changeTrust({ asset: usdc, source: zoe.publicKey() }))
      .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: '2', destination: sponsor.publicKey(), destAsset: usdc, destAmount: '1000', path: [] }))
      .setTimeout(300).build();
    tx.sign(sponsor, ada, sam, zoe);
    onSent((await horizon.submitTransaction(tx)).hash);
    await seen(zoe.publicKey());
  } catch { throw new Declined('The test accounts couldn’t be set up. Stellar’s testnet may be busy; try again.'); }
  return { sponsor: useKey(sponsor), ada: useKey(ada), sam: useKey(sam), zoe: useKey(zoe) };
}

/** The same offer a real teacher would send, locked through the same contract. */
export async function lockDemo(cast: Cast, onSent: (hash: string) => void): Promise<{ id: string; fragment: string }> {
  const offer: Offer = {
    v: 3, id: cast.sponsor.slice(-12), expires: Math.floor(Date.now() / 1000) + 86400, title: 'Maths exam prep', details: 'Sam and Zoe each score 60% or more on the final test. Ada teaches the course.',
    payees: [{ name: 'Ada', address: cast.ada, amount: '50' }, { name: 'Sam', address: cast.sam, amount: '100' }, { name: 'Zoe', address: cast.zoe, amount: '100' }], deliverSecs: 86400, reviewSecs: 60,
  };
  const fragment = encode(offer);
  const id = await act<Uint8Array>(cast.sponsor, 'fund', {
    client: cast.sponsor, payees: offer.payees.map((p) => [p.address, toStroops(p.amount)]), terms: await fingerprint(fragment), deliver_secs: BigInt(offer.deliverSecs), review_secs: BigInt(offer.reviewSecs),
  }, onSent);
  return { id: toHex(id), fragment };
}

export const step = (who: string, what: 'deliver' | 'object' | 'approve' | 'release', id: string, onSent: (hash: string) => void) => act(who, what, { id: fromHex(id) }, onSent);
export const giveBack = (who: string, id: string, onSent: (hash: string) => void) => act(who, 'refund', { id: fromHex(id), by: who }, onSent);

/** Real balances, read from the network. */
export async function balances(cast: Cast): Promise<Record<keyof Cast, string> | null> {
  try {
    const read = async (a: string) => {
      const r = await fetch(`${HORIZON}/accounts/${a}`, { cache: 'no-store' });
      return ((await r.json()).balances as { asset_code?: string; balance: string }[]).find((b) => b.asset_code === 'USDC')!.balance;
    };
    const [sponsor, ada, sam, zoe] = await Promise.all([read(cast.sponsor), read(cast.ada), read(cast.sam), read(cast.zoe)]);
    return { sponsor, ada, sam, zoe };
  } catch { return null; }
}
