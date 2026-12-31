import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fromHex, overdue, toHex } from './jobs.ts';

test('only an overdue job can be closed by a stranger', () => {
  const at = (status: number, now: number) => overdue({ status, release_at: 100n, split_at: 200n }, now);
  assert.equal(at(1, 99), null); assert.equal(at(1, 100), 'release'); // delivered
  assert.equal(at(2, 199), null); assert.equal(at(2, 200), 'split'); // disputed
  for (const s of [0, 3, 4]) assert.equal(at(s, 1e9), null); // funded, released, refunded
});
test('job ids survive the trip through a link', () => {
  const id = Uint8Array.from({ length: 32 }, (_, i) => i * 8);
  assert.deepEqual(fromHex(toHex(id)), id); assert.equal(toHex(id).length, 64);
});
