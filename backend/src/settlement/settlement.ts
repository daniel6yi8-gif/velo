import { Controller, Get, Injectable, Logger, UseGuards } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Account, Keypair, Memo, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { AuthGuard, CurrentMerchant, Merchant } from '../auth/auth';
import { config } from '../config';
import { Db } from '../db';
import { horizon, horizonGet, loadAccount, passphrase, usdc } from '../stellar';

@Controller('settlements')
@UseGuards(AuthGuard)
export class SettlementsController {
  constructor(private db: Db) {}

  @Get()
  async list(@CurrentMerchant() m: Merchant) {
    const [balance] = await this.db.query(`SELECT COALESCE(SUM(net_usdc), 0)::text AS unsettled_usdc FROM ledger_entries WHERE merchant_id = $1 AND settlement_id IS NULL`, [m.id]);
    const data = await this.db.query('SELECT id, amount_usdc, destination, status, tx_hash, error, created_at, settled_at FROM settlements WHERE merchant_id = $1 ORDER BY created_at DESC LIMIT 100', [m.id]);
    return { ...balance, data };
  }
}

/** Pays each merchant's unsettled net balance from the treasury.
 * Money safety: ledger rows are attached to the settlement BEFORE submitting, so a balance can never be paid twice.
 * A definite Horizon rejection releases them for the next run. An ambiguous failure (timeout/5xx/crash) stays 'submitting'
 * until resolveSubmitting() gets a final answer from the chain; it is never resubmitted. */
@Injectable()
export class SettlementService {
  private log = new Logger('Settlement');
  constructor(private db: Db) {}

  @Cron('0 2 * * *')
  async runDaily() {
    if (!config().TREASURY_SECRET) return this.log.warn('TREASURY_SECRET not set; skipping settlement run');
    await this.settleAll();
  }

  /** Finishes settlements whose outcome was unknown, using the chain as the source of truth. */
  @Cron('*/5 * * * *')
  async resolveSubmitting() {
    const open = await this.db.query<{ id: string; tx_hash: string | null; tx_valid_until: Date | null; old: boolean }>(
      `SELECT id, tx_hash, tx_valid_until, created_at < now() - interval '10 minutes' AS old FROM settlements WHERE status = 'submitting' ORDER BY created_at LIMIT 50`);
    for (const s of open) {
      try {
        await this.resolve(s);
      } catch (e) {
        this.log.warn(`settlement ${s.id}: could not resolve yet: ${(e as Error).message}`);
      }
    }
  }

  private async resolve(s: { id: string; tx_hash: string | null; tx_valid_until: Date | null; old: boolean }) {
    // No hash saved means nothing was ever submitted: settleMerchant saves it first, and only while the row is still 'submitting'.
    if (!s.tx_hash) return s.old ? this.release(s.id, 'never submitted', null) : undefined;
    // The two answers can come from different Horizon nodes, so wait an hour: a node that far behind is not serving traffic,
    // and releasing late costs nothing (payouts run daily) while releasing wrongly pays twice.
    // Read the ledger clock BEFORE looking the transaction up: if that ledger closed after the transaction's
    // time bound and the transaction still isn't there, it can never be applied.
    const ledger = await horizonGet<{ _embedded: { records: { closed_at: string }[] } }>('/ledgers?order=desc&limit=1');
    const tx = await horizonGet<{ successful: boolean }>(`/transactions/${s.tx_hash}`);
    if (tx?.successful) return this.complete(s.id);
    if (tx) return this.release(s.id, 'transaction failed on chain', s.tx_hash);
    const closed = Date.parse(ledger?._embedded.records[0]?.closed_at ?? '');
    if (s.tx_valid_until && closed > s.tx_valid_until.getTime() + 3600_000) await this.release(s.id, 'transaction expired without reaching the chain', s.tx_hash);
  }

  private async complete(id: string) {
    const row = await this.db.one(`UPDATE settlements SET status = 'completed', error = NULL, settled_at = now() WHERE id = $1 AND status = 'submitting' RETURNING amount_usdc, destination, tx_hash`, [id]);
    if (row) this.log.log(`settlement ${id}: ${row.amount_usdc} USDC -> ${row.destination} tx ${row.tx_hash}`);
  }

  /** Definitely not applied on-chain: give the balance back to the next run. `hash` must still match, so a payout that has moved on is left alone. */
  private async release(id: string, error: string, hash: string | null) {
    const released = await this.db.tx(async (c) => {
      const { rowCount } = await c.query(`UPDATE settlements SET status = 'failed', error = $2 WHERE id = $1 AND status = 'submitting' AND tx_hash IS NOT DISTINCT FROM $3`, [id, error, hash]);
      if (rowCount) await c.query('UPDATE ledger_entries SET settlement_id = NULL WHERE settlement_id = $1', [id]);
      return Boolean(rowCount);
    });
    if (released) this.log.error(`settlement ${id} failed, balance released: ${error}`);
  }

  async settleAll() {
    const merchants = await this.db.query<{ id: string; stellar_address: string }>(
      `SELECT m.id, m.stellar_address FROM merchants m JOIN ledger_entries l ON l.merchant_id = m.id
       WHERE l.settlement_id IS NULL AND m.stellar_address IS NOT NULL AND m.status = 'active'
       GROUP BY m.id HAVING SUM(l.net_usdc) >= $1`, [config().SETTLEMENT_MIN_USDC]);
    const results = [];
    for (const m of merchants) results.push(await this.settleMerchant(m.id, m.stellar_address));
    return results;
  }

  async settleMerchant(merchantId: string, destination: string) {
    const s = await this.db.tx(async (c) => {
      const locked = await c.query('SELECT id FROM ledger_entries WHERE merchant_id = $1 AND settlement_id IS NULL FOR UPDATE', [merchantId]);
      if (!locked.rowCount) return undefined;
      const ids = locked.rows.map((r) => r.id);
      const { rows: [st] } = await c.query(
        `INSERT INTO settlements (merchant_id, amount_usdc, destination) SELECT $1, SUM(net_usdc), $2 FROM ledger_entries WHERE id = ANY($3) RETURNING id, amount_usdc::text AS amount`,
        [merchantId, destination, ids]);
      await c.query('UPDATE ledger_entries SET settlement_id = $1 WHERE id = ANY($2)', [st.id, ids]);
      return st as { id: string; amount: string };
    });
    if (!s) return undefined;

    let txHash: string | undefined;
    try {
      const kp = Keypair.fromSecret(config().TREASURY_SECRET!);
      const account = await loadAccount(kp.publicKey());
      if (!account) throw new Error('treasury account not found');
      const tx = new TransactionBuilder(new Account(kp.publicKey(), account.sequence), { fee: '1000', networkPassphrase: passphrase() })
        .addOperation(Operation.payment({ destination, asset: usdc(), amount: s.amount }))
        .addMemo(Memo.hash(Buffer.from(s.id.replace(/-/g, '').padEnd(64, '0'), 'hex')))
        .setTimeout(120)
        .build();
      tx.sign(kp);
      const hash = Buffer.from(tx.hash()).toString('hex');
      const claimed = await this.db.one(`UPDATE settlements SET tx_hash = $2, tx_valid_until = to_timestamp($3) WHERE id = $1 AND status = 'submitting' RETURNING id`, [s.id, hash, Number(tx.timeBounds!.maxTime)]);
      if (!claimed) return { id: s.id, status: 'failed', error: 'released before it was submitted' };
      txHash = hash;
      await horizon().submitTransaction(tx);
      await this.complete(s.id);
      return { id: s.id, status: 'completed', tx_hash: txHash };
    } catch (e: any) {
      const status = e?.response?.status;
      const codes = e?.response?.data?.extras?.result_codes;
      const msg = codes ? JSON.stringify(codes) : String(e?.message ?? e);
      if (status === 400 || !txHash) {
        await this.release(s.id, msg, txHash ?? null);
        return { id: s.id, status: 'failed', error: msg };
      }
      await this.db.query('UPDATE settlements SET error = $2 WHERE id = $1', [s.id, `waiting for the network to confirm: ${msg}`]);
      this.log.error(`settlement ${s.id} AMBIGUOUS (tx ${txHash}); will be resolved from the chain: ${msg}`);
      return { id: s.id, status: 'submitting', tx_hash: txHash, error: msg };
    }
  }
}
