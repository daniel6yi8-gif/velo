import type { contract as Contract } from '@stellar/stellar-sdk';

export const JOBS_CONTRACT = process.env.NEXT_PUBLIC_JOBS_CONTRACT || 'CDDZRXDFHRSRNL5SASAQSPYG47WCASDSTNOIAS6MOB25GHOZ6CQBYYST';
/** Issues the test USDC that JOBS_CONTRACT holds, and keeps a standing offer to sell it for free test XLM (scripts/test-money.sh).
    Another contract may hold another token, so without its issuer there is no button rather than the wrong money. */
export const TEST_USDC_ISSUER = process.env.NEXT_PUBLIC_TEST_USDC_ISSUER || (process.env.NEXT_PUBLIC_JOBS_CONTRACT ? '' : 'GDMT7QRULFNJWQIQCRLWFBUV4VHJTQ44ST2SUKVWHESOUVZ6U2FN3OR7');
const HORIZON = 'https://horizon-testnet.stellar.org';
const RPC = 'https://soroban-testnet.stellar.org';
const PASSPHRASE = 'Test SDF Network ; September 2015'; // the prototype is testnet-only on purpose

export const STATUS = ['funded', 'delivered', 'disputed', 'released', 'refunded'] as const;
export type Job = { client: string; shares: { to: string; amount: bigint; due: bigint; paid: boolean; returns: boolean }[]; total: bigint; back: bigint; back_paid: boolean; terms: Uint8Array; deliver_secs: bigint; deliver_by: bigint; review_secs: bigint; release_at: bigint; status: number };
type Result<T> = { isErr(): boolean; unwrap(): T };
type Tx<T> = Contract.AssembledTransaction<Result<T>>;
type Jobs = Contract.Client & Record<'get' | 'deliver' | 'approve' | 'release' | 'object' | 'refund' | 'claim' | 'claim_back' | 'keep_share' | 'fund', (args: Record<string, unknown>) => Promise<Tx<unknown>>>
  & { find(args: Record<string, unknown>): Promise<{ result: Uint8Array | undefined }> };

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
  const net = await f.getNetworkDetails();
  if (net.networkPassphrase && net.networkPassphrase !== PASSPHRASE) throw new Declined('Your wallet is on another network. Open Freighter, switch to Test Net, then try again.');
  return address;
}

/** Gives a wallet test USDC with one signature: it buys from Velo's standing testnet offer. No server or secret is involved. */
export async function getTestMoney(stroops: bigint): Promise<void> {
  const me = await connect();
  const [{ Asset, BASE_FEE, Horizon, NotFoundError, Operation, TransactionBuilder }, freighter] = await Promise.all([import('@stellar/stellar-sdk'), import('@stellar/freighter-api')]);
  const horizon = new Horizon.Server(HORIZON);
  const offline = () => new Declined('Can’t reach Stellar right now. Nothing happened; try again.');
  let account;
  try { account = await horizon.loadAccount(me); }
  catch (e) {
    if (!(e instanceof NotFoundError)) throw offline();
    // A brand-new wallet: Stellar's own test faucet opens the account.
    const r = await fetch(`https://friendbot.stellar.org/?addr=${me}`).catch(() => { throw offline(); });
    if (!r.ok) throw new Declined('Stellar’s free test account service is busy. Try again in a minute.');
    account = await horizon.loadAccount(me).catch(() => { throw offline(); });
  }
  const usdc = new Asset('USDC', TEST_USDC_ISSUER), units = (n: bigint) => `${n / 10_000_000n}.${(n % 10_000_000n).toString().padStart(7, '0')}`;
  const tx = new TransactionBuilder(account, { fee: String(Number(BASE_FEE) * 100), networkPassphrase: PASSPHRASE })
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: units(stroops / 1000n + 1n), destination: me, destAsset: usdc, destAmount: units(stroops), path: [] }))
    .setTimeout(180).build();
  const s = await freighter.signTransaction(tx.toXDR(), { networkPassphrase: PASSPHRASE, address: me });
  if (s.error || !s.signedTxXdr) throw new Declined('You didn’t sign, so nothing happened.');
  try { await horizon.submitTransaction(TransactionBuilder.fromXDR(s.signedTxXdr, PASSPHRASE)); }
  catch (e) {
    if ((e as { response?: { status?: number } }).response?.status === 400) throw new Declined('Stellar refused this. Check that the wallet still has some test XLM, then try again.');
    throw new Error('We couldn’t confirm the result. Check your wallet’s balance before you try again.');
  }
}

/** Job ids are 32 bytes, written as 64 hex characters in links. */
export const toHex = (id: Uint8Array) => Array.from(id, (b) => b.toString(16).padStart(2, '0')).join('');
export const fromHex = (id: string) => Uint8Array.from(id.match(/../g) ?? [], (h) => parseInt(h, 16));

export async function getJob(id: string): Promise<Job | null> {
  const r = (await (await jobs()).get({ id: fromHex(id) })).result;
  return r.isErr() ? null : (r.unwrap() as Job);
}

/** Seconds since 1970 by Stellar's clock, which is what the contract obeys. The visitor's own clock may be wrong. */
export async function ledgerTime(): Promise<number> {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"getLatestLedger"}' });
  const t = Number((await r.json()).result?.closeTime);
  if (!t) throw new Error('no ledger time');
  return t;
}

/** The job this client already locked for these terms, so a retry finds it instead of paying again. */
export async function findJob(client: string, terms: Uint8Array): Promise<Uint8Array | undefined> {
  try { return (await (await jobs()).find({ client, terms })).result; }
  catch { throw new Declined('Can’t reach Stellar right now. Nothing happened; try again.'); }
}

export async function act<T = void>(address: string, method: 'deliver' | 'approve' | 'release' | 'object' | 'refund' | 'claim' | 'claim_back' | 'keep_share' | 'fund', args: Record<string, unknown>): Promise<T> {
  const job = await jobs(address).catch(() => { throw new Declined('Can’t reach Stellar right now. Nothing happened; try again.'); });
  let tx: Tx<unknown>, refused: boolean;
  // Reading `result` throws when the token itself refuses (no balance, no trustline), so it belongs in here.
  try { tx = await job[method](args); refused = tx.result.isErr(); }
  catch { throw new Declined(method === 'fund' ? 'This payment can’t go through. Check that this account holds enough of Velo’s test USDC and is on Test Net.' : 'Stellar refused that step. The job may have just changed; try again.'); }
  if (refused) throw new Declined('That isn’t possible right now. The job may have just changed.');
  let sent: Awaited<ReturnType<typeof tx.signAndSend>> | undefined;
  try { sent = await tx.signAndSend(); return sent.result.unwrap() as T; }
  catch (e) {
    if (e instanceof Declined) throw e;
    if (sent?.getTransactionResponse?.status === 'FAILED') throw new Declined('Stellar turned that down, so nothing happened. Try again.');
    throw new Error(method === 'fund' ? 'We couldn’t confirm the result. Press the button again in a minute: if the money is already locked, you’ll go straight to the job. You can’t be charged twice.' : 'We couldn’t confirm the result. Wait a minute and check this page before you try again.');
  }
}
