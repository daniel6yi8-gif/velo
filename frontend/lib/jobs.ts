import type { contract as Contract } from '@stellar/stellar-sdk';

export const JOBS_CONTRACT = process.env.NEXT_PUBLIC_JOBS_CONTRACT || 'CAX6TZLCWP4MGTJSF6M6EJ2PCYAZIPPDZ4UN4S5WHZ5UU4TGET3BALZN';
const RPC = 'https://soroban-testnet.stellar.org';
const PASSPHRASE = 'Test SDF Network ; September 2015'; // the prototype is testnet-only on purpose

export const STATUS = ['funded', 'delivered', 'disputed', 'released', 'refunded'] as const;
export type Job = { client: string; shares: { to: string; amount: bigint; paid: boolean }[]; total: bigint; terms: Uint8Array; deliver_by: bigint; review_secs: bigint; release_at: bigint; status: number };
type Result<T> = { isErr(): boolean; unwrap(): T };
type Tx<T> = Contract.AssembledTransaction<Result<T>>;
type Jobs = Contract.Client & Record<'get' | 'deliver' | 'approve' | 'release' | 'object' | 'refund' | 'claim' | 'fund', (args: Record<string, unknown>) => Promise<Tx<unknown>>>;

const cache = new Map<string, Promise<Jobs>>();
function jobs(address?: string): Promise<Jobs> {
  const key = address ?? '';
  const made = cache.get(key) ?? (async () => {
    // Loaded on demand: the SDK is large and no other page needs it.
    const [{ contract }, freighter] = await Promise.all([import('@stellar/stellar-sdk'), import('@stellar/freighter-api')]);
    const options = {
      contractId: JOBS_CONTRACT, rpcUrl: RPC, networkPassphrase: PASSPHRASE, publicKey: address,
      signTransaction: async (xdr: string) => {
        const s = await freighter.signTransaction(xdr, { networkPassphrase: PASSPHRASE, address });
        if (s.error || !s.signedTxXdr) throw new Declined('You didn’t sign, so nothing happened.');
        return { signedTxXdr: s.signedTxXdr, signerAddress: s.signerAddress };
      },
    };
    // The contract can't change, so its interface is downloaded once and reused when a wallet connects.
    return (address ? new contract.Client((await jobs()).spec, options) : await contract.Client.from(options)) as Jobs;
  })();
  cache.set(key, made);
  made.catch(() => cache.delete(key)); // a network failure must not stick
  return made;
}

/** Start downloading before the person presses anything. */
export const warm = () => { jobs().catch(() => undefined); };

export class Declined extends Error {}

export async function connect(): Promise<string> {
  const f = await import('@stellar/freighter-api');
  if (!(await f.isConnected()).isConnected) throw new Declined('Freighter isn’t installed in this browser. Get it at freighter.app, then reload.');
  const { address, error } = await f.requestAccess();
  if (error || !address) throw new Declined('Freighter didn’t share your address. Unlock it and try again.');
  return address;
}

export async function getJob(id: string): Promise<Job | null> {
  const r = (await (await jobs()).get({ id: BigInt(id) })).result;
  return r.isErr() ? null : (r.unwrap() as Job);
}

export async function act<T = void>(address: string, method: 'deliver' | 'approve' | 'release' | 'object' | 'refund' | 'claim' | 'fund', args: Record<string, unknown>): Promise<T> {
  let tx: Tx<unknown>;
  try { tx = await (await jobs(address))[method](args); }
  catch { throw new Declined(method === 'fund' ? 'This payment can’t go through. Check that this account holds enough of Velo’s test USDC and is on Test Net.' : 'Stellar refused that step. The job may have just changed; try again.'); }
  if (tx.result.isErr()) throw new Declined('That isn’t possible right now. The job may have just changed.');
  try { return (await tx.signAndSend()).result.unwrap() as T; }
  catch (e) {
    if (e instanceof Declined) throw e;
    throw new Error('We couldn’t confirm the result. Check your wallet’s history before you try again.');
  }
}
