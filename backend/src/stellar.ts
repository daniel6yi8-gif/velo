import { Account, Asset, BASE_FEE, Horizon, Memo, Networks, Operation, StrKey, TransactionBuilder } from '@stellar/stellar-sdk';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { config } from './config';
import { toStroops } from './lib/money';

export const passphrase = () => (config().STELLAR_NETWORK === 'mainnet' ? Networks.PUBLIC : Networks.TESTNET);
export const usdc = () => new Asset(config().USDC_ASSET_CODE, config().USDC_ASSET_ISSUER);
export const horizon = () => new Horizon.Server(config().HORIZON_URL, { allowHttp: config().HORIZON_URL.startsWith('http://') });
export const isAccount = (a: string) => StrKey.isValidEd25519PublicKey(a);

/** GET from Horizon with a deadline (the SDK's own reads have none). undefined = Horizon answered 404. */
export async function horizonGet<T = any>(path: string): Promise<T | undefined> {
  const res = await fetch(config().HORIZON_URL + path, { signal: AbortSignal.timeout(10_000) });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`Horizon returned HTTP ${res.status}`);
  return (await res.json()) as T;
}

type Balance = { asset_code?: string; asset_issuer?: string; balance: string; is_authorized?: boolean };
type AccountInfo = { sequence: string; balances: Balance[] };
export const loadAccount = (id: string) => horizonGet<AccountInfo>(`/accounts/${id}`);

/** Loads an account that must be able to hold USDC; every failure is a message a person can act on. */
async function usdcAccount(id: string, who: string) {
  const c = config();
  const account = await loadAccount(id).catch(() => { throw new ServiceUnavailableException('Stellar network is not responding. Try again in a minute.'); });
  if (!account) throw new BadRequestException(`${who} does not exist on Stellar ${c.STELLAR_NETWORK}`);
  const line = account.balances.find((b) => b.asset_code === c.USDC_ASSET_CODE && b.asset_issuer === c.USDC_ASSET_ISSUER);
  if (!line || line.is_authorized === false) throw new BadRequestException(`${who} has no USDC trustline. Add USDC (issuer ${c.USDC_ASSET_ISSUER}) in your wallet first.`);
  return { account, balance: line.balance };
}

/** A payout to an account without a trustline fails every night, so refuse it when it is entered. */
export async function assertPayoutAddress(address: string) {
  if (address === config().TREASURY_PUBLIC_KEY) throw new BadRequestException('that is the Velo treasury address, not yours');
  await usdcAccount(address, 'That account');
}

/** Payment instructions: pay the treasury, identify the invoice by MEMO_ID = invoice.ref.
 * MEMO_ID (not muxed M-addresses) because every major wallet supports memos; the reconciler accepts both. */
export function paymentInstructions(ref: string, due: string) {
  const c = config();
  const amount = due.includes('.') ? due.replace(/\.?0+$/, '') : due;
  const q = new URLSearchParams({ destination: c.TREASURY_PUBLIC_KEY, amount, asset_code: c.USDC_ASSET_CODE, asset_issuer: c.USDC_ASSET_ISSUER, memo: ref, memo_type: 'MEMO_ID' });
  if (c.STELLAR_NETWORK === 'testnet') q.set('network_passphrase', Networks.TESTNET);
  // SEP-7 values are percent-encoded; wallets do not decode "+" as a space.
  return { destination: c.TREASURY_PUBLIC_KEY, amount, asset_code: c.USDC_ASSET_CODE, asset_issuer: c.USDC_ASSET_ISSUER, memo: ref, memo_type: 'MEMO_ID', sep7: `web+stellar:pay?${q.toString().replace(/\+/g, '%20')}` };
}

export async function buildPaymentXdr(payer: string, ref: string, due: string) {
  const { account, balance } = await usdcAccount(payer, 'Your account');
  if (toStroops(balance) < toStroops(due)) throw new BadRequestException(`Not enough USDC: this account holds ${balance}, the invoice needs ${due}.`);
  const tx = new TransactionBuilder(new Account(payer, account.sequence), { fee: String(Number(BASE_FEE) * 10), networkPassphrase: passphrase() })
    .addOperation(Operation.payment({ destination: config().TREASURY_PUBLIC_KEY, asset: usdc(), amount: due }))
    .addMemo(Memo.id(ref))
    .setTimeout(300)
    .build();
  return { xdr: tx.toXDR(), network_passphrase: passphrase() };
}
