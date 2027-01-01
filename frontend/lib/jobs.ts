import type { contract as Contract, Keypair } from '@stellar/stellar-sdk';

export const JOBS_CONTRACT = process.env.NEXT_PUBLIC_JOBS_CONTRACT || 'CD4ZGT6RSM7ANXTIBL23ORSRXWO3DI4TE4PGHOUGF7QO5CJ2UXLLTXWK';
/** Issues the test USDC that JOBS_CONTRACT holds, and keeps a standing offer to sell it for free test XLM (scripts/test-money.sh).
    Another contract may hold another token, so without its issuer there is no button rather than the wrong money. */
export const TEST_USDC_ISSUER = process.env.NEXT_PUBLIC_TEST_USDC_ISSUER || (process.env.NEXT_PUBLIC_JOBS_CONTRACT ? '' : 'GDMT7QRULFNJWQIQCRLWFBUV4VHJTQ44ST2SUKVWHESOUVZ6U2FN3OR7');
const HORIZON = 'https://horizon-testnet.stellar.org';
const RPC = 'https://soroban-testnet.stellar.org';
const PASSPHRASE = 'Test SDF Network ; September 2015'; // the prototype is testnet-only on purpose

/** The contract is general: its "job" is an award here, its "client" the sponsor, and its first payee (the "lead") the teacher. */
export const STATUS = ['funded', 'delivered', 'disputed', 'released', 'refunded'] as const;
export type Job = { client: string; shares: { to: string; amount: bigint; due: bigint; paid: boolean; returns: boolean }[]; total: bigint; back: bigint; back_paid: boolean; terms: Uint8Array; deliver_secs: bigint; deliver_by: bigint; review_secs: bigint; release_at: bigint; split_at: bigint; status: number };
type Result<T> = { isErr(): boolean; unwrap(): T };
type Tx<T> = Contract.AssembledTransaction<Result<T>>;
type Jobs = Contract.Client & Record<'get' | 'deliver' | 'approve' | 'release' | 'object' | 'refund' | 'claim' | 'claim_back' | 'keep_share' | 'split' | 'fund', (args: Record<string, unknown>) => Promise<Tx<unknown>>>
  & { find(args: Record<string, unknown>): Promise<{ result: Uint8Array | undefined }> };

/** Throwaway testnet keys made by this page or process. They live in memory only and never hold anyone's money. */
const throwaway = new Map<string, Keypair>();
export const useKey = (key: Keypair) => { throwaway.set(key.publicKey(), key); return key.publicKey(); };

async function sign(xdr: string, address: string): Promise<string> {
  const own = throwaway.get(address);
  if (own) {
    const { TransactionBuilder } = await import('@stellar/stellar-sdk');
    const tx = TransactionBuilder.fromXDR(xdr, PASSPHRASE);
    tx.sign(own);
    return tx.toXDR();
  }
  const s = await (await import('@stellar/freighter-api')).signTransaction(xdr, { networkPassphrase: PASSPHRASE, address });
  if (s.error || !s.signedTxXdr) throw new Declined('You didn’t sign, so nothing happened.');
  return s.signedTxXdr;
}

const cache = new Map<string, Promise<Jobs>>();
function jobs(address?: string): Promise<Jobs> {
  const key = address ?? '';
  const made = cache.get(key) ?? (async () => {
    // Loaded on demand: the SDK is large and no other page needs it.
    const { contract } = await import('@stellar/stellar-sdk');
    const options = {
      contractId: JOBS_CONTRACT, rpcUrl: RPC, networkPassphrase: PASSPHRASE, publicKey: address,
      signTransaction: async (xdr: string) => ({ signedTxXdr: await sign(xdr, address!), signerAddress: address }),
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

/** Contract calls go through another server than the one that opens accounts, and it can be a few seconds behind. */
export async function seen(address: string): Promise<void> {
  const { rpc } = await import('@stellar/stellar-sdk');
  const server = new rpc.Server(RPC);
  for (let i = 0; i < 12; i++) {
    try { await server.getAccount(address); return; } catch { await new Promise((r) => setTimeout(r, 1000)); }
  }
  throw new Declined('Stellar is slow right now. Try again in a minute.');
}

/** Stellar's own faucet opens a testnet account with free test XLM. */
export async function openAccount(address: string): Promise<void> {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${address}`).catch(() => { throw new Declined('Can’t reach Stellar right now. Nothing happened; try again.'); });
  if (!r.ok) throw new Declined('Stellar’s free test account service is busy. Try again in a minute.');
  await seen(address);
}

/** Gives a wallet test USDC with one signature: it buys from Velo's standing testnet offer. No server or secret is involved. */
export async function getTestMoney(stroops: bigint): Promise<void> {
  const me = await connect();
  const { Asset, BASE_FEE, Horizon, NotFoundError, Operation, TransactionBuilder } = await import('@stellar/stellar-sdk');
  const horizon = new Horizon.Server(HORIZON);
  const offline = () => new Declined('Can’t reach Stellar right now. Nothing happened; try again.');
  let account;
  try { account = await horizon.loadAccount(me); }
  catch (e) {
    if (!(e instanceof NotFoundError)) throw offline();
    // A brand-new wallet: Stellar's own test faucet opens the account.
    await openAccount(me);
    account = await horizon.loadAccount(me).catch(() => { throw offline(); });
  }
  const usdc = new Asset('USDC', TEST_USDC_ISSUER), units = (n: bigint) => `${n / 10_000_000n}.${(n % 10_000_000n).toString().padStart(7, '0')}`;
  const tx = new TransactionBuilder(account, { fee: String(Number(BASE_FEE) * 100), networkPassphrase: PASSPHRASE })
    .addOperation(Operation.changeTrust({ asset: usdc }))
    .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: units(stroops / 1000n + 1n), destination: me, destAsset: usdc, destAmount: units(stroops), path: [] }))
    .setTimeout(180).build();
  const signed = await sign(tx.toXDR(), me);
  try { await horizon.submitTransaction(TransactionBuilder.fromXDR(signed, PASSPHRASE)); }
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

export async function act<T = void>(address: string, method: 'deliver' | 'approve' | 'release' | 'object' | 'refund' | 'claim' | 'claim_back' | 'keep_share' | 'split' | 'fund', args: Record<string, unknown>, onSent?: (hash: string) => void): Promise<T> {
  const job = await jobs(address).catch(() => { throw new Declined('Can’t reach Stellar right now. Nothing happened; try again.'); });
  let tx: Tx<unknown>, refused: boolean;
  // Reading `result` throws when the token itself refuses (no balance, no trustline), so it belongs in here.
  try { tx = await job[method](args); refused = tx.result.isErr(); }
  catch { throw new Declined(method === 'fund' ? 'This payment can’t go through. Check that this account holds enough of Velo’s test USDC and is on Test Net.' : 'Stellar refused that step. The award may have just changed; try again.'); }
  if (refused) throw new Declined('That isn’t possible right now. The award may have just changed.');
  let sent: Awaited<ReturnType<typeof tx.signAndSend>> | undefined;
  try { sent = await tx.signAndSend(); if (sent.sendTransactionResponse?.hash) onSent?.(sent.sendTransactionResponse.hash); return sent.result.unwrap() as T; }
  catch (e) {
    if (e instanceof Declined) throw e;
    if (sent?.getTransactionResponse?.status === 'FAILED') throw new Declined('Stellar turned that down, so nothing happened. Try again.');
    throw new Error(method === 'fund' ? 'We couldn’t confirm the result. Press the button again in a minute: if the money is already locked, you’ll go straight to the award. You can’t be charged twice.' : 'We couldn’t confirm the result. Wait a minute and check this page before you try again.');
  }
}

/** What anyone may do to this job right now without being part of it, by Stellar's clock. */
export function overdue(job: Pick<Job, 'status' | 'release_at' | 'split_at'>, now: number): 'release' | 'split' | null {
  if (STATUS[job.status] === 'delivered' && now >= Number(job.release_at)) return 'release';
  if (STATUS[job.status] === 'disputed' && now >= Number(job.split_at)) return 'split';
  return null;
}

/** A fresh throwaway account that can press "release" for people without a wallet. */
export async function hireHelper(): Promise<string> {
  const a = useKey((await import('@stellar/stellar-sdk')).Keypair.random());
  await openAccount(a);
  return a;
}
let pageHelper: Promise<string> | undefined;

/** Closes an overdue job, so nobody needs a wallet for silence to pay. The contract decides who gets what. Rejects if it isn't closed within 45 seconds. */
export async function settleOverdue(id: string, helper?: string): Promise<void> {
  const [job, now] = await Promise.all([getJob(id), ledgerTime()]);
  const what = job && overdue(job, now);
  if (!what) return;
  const close = async () => {
    if (!helper) { pageHelper ??= hireHelper(); pageHelper.catch(() => { pageHelper = undefined; }); }
    await act(helper ?? await pageHelper!, what, { id: fromHex(id) });
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('timed out')), 45_000); });
  try { await Promise.race([close(), late]); }
  catch (e) {
    const after = await getJob(id).catch(() => null);
    if (after && after.status !== job.status) return; // someone else closed it first, which is just as good
    throw e;
  } finally { clearTimeout(timer); }
}

/** Ids of jobs whose latest event left them delivered or disputed. The network keeps seven days of events. */
export async function openJobs(): Promise<string[]> {
  // One stalled reply must not use up the whole payout run, so each request is short and repeated.
  const rpc = async (method: string, params?: object) => {
    for (let i = 1; ; i++) {
      try {
        const res = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(5000) });
        const r = await res.json();
        if (r.error) throw new Error(`${method}: ${r.error.message}`);
        return r.result;
      } catch (e) { if (i >= 4) throw e; }
    }
  };
  const { oldestLedger, latestLedger } = await rpc('getHealth');
  type Event = { topicJson?: { bytes?: string }[]; valueJson?: { map?: { val?: { u32?: number } }[] } };
  // One request searches about 10,000 ledgers, so the week is read in parallel pieces.
  const read = async (from: number) => {
    const found: Event[] = [];
    let cursor: string | undefined;
    for (;;) {
      const r = await rpc('getEvents', { ...(cursor ? {} : { startLedger: from }), filters: [{ type: 'contract', contractIds: [JOBS_CONTRACT] }], pagination: { limit: 1000, ...(cursor ? { cursor } : {}) }, xdrFormat: 'json' });
      found.push(...r.events);
      if (!r.cursor || r.cursor === cursor || Number(BigInt(r.cursor.split('-')[0]) >> 32n) >= Math.min(from + PIECE - 1, latestLedger)) return found;
      cursor = r.cursor;
    }
  };
  const PIECE = 10_000, starts: number[] = [];
  for (let from = oldestLedger + 100; from <= latestLedger; from += PIECE) starts.push(from);
  const last = new Map<string, number>();
  // Oldest piece first. A piece may read past its end, but the next one then repeats those events in order.
  for (const e of (await Promise.all(starts.map(read))).flat()) {
    const id = e.topicJson?.[1]?.bytes, status = e.valueJson?.map?.[0]?.val?.u32;
    if (typeof id === 'string' && typeof status === 'number') last.set(id, status);
  }
  return [...last].filter(([, s]) => STATUS[s] === 'delivered' || STATUS[s] === 'disputed').map(([id]) => id);
}
