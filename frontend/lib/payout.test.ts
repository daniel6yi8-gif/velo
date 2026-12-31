import assert from 'node:assert/strict';
import { test } from 'node:test';
import { payOut } from './payout.ts';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `job${i}`);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const base = { due: async () => true, hire: async () => 'helper', settle: async () => sleep(2), pause: 1 };

test('a refused helper account does not stop the others', async () => {
  let n = 0;
  const r = await payOut(ids(8), { ...base, hire: async () => { if (n++ === 0) throw new Error('faucet busy'); return `h${n}`; }, stop: Date.now() + 2000 });
  assert.equal(r.closed.length, 8); assert.deepEqual([r.failed, r.left], [[], 0]);
});
test('no helper at all: every due job is reported as left', async () => {
  const r = await payOut(ids(3), { ...base, hire: async () => { throw new Error('down'); }, stop: Date.now() + 2000 });
  assert.deepEqual(r, { closed: [], failed: [], left: 3 });
});
test('pays while a list too long to finish is still being read', async () => {
  const r = await payOut(ids(200), { ...base, due: async () => { await sleep(30); return true; }, stop: Date.now() + 200 });
  assert.ok(r.closed.length > 0); assert.ok(r.left > 0); assert.equal(r.closed.length + r.left, 200);
});
test('a stuck payout cannot hold the answer past the limit', async () => {
  const t = Date.now(), r = await payOut(ids(1), { ...base, settle: () => sleep(3000), stop: t + 100 });
  assert.ok(Date.now() - t < 1000); assert.equal(r.left, 1);
});
test('only due jobs are paid, once each, and failures are named', async () => {
  const seen: string[] = [];
  const r = await payOut(ids(25), { ...base, due: async (id) => { if (id === 'job3') throw new Error('rpc'); return id !== 'job4'; }, settle: async (id) => { seen.push(id); if (id === 'job5') throw new Error('refused'); }, stop: Date.now() + 2000 });
  assert.equal(new Set(seen).size, seen.length); assert.equal(r.closed.length, 22); assert.deepEqual(r.failed.sort(), ['job3', 'job5']); assert.equal(r.left, 0);
  assert.ok(!seen.includes('job4'));
});
