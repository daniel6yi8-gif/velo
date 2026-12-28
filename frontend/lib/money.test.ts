import assert from 'node:assert/strict';
import test from 'node:test';
import { bpsToPercent, countdown, fmt, quote, toStroops } from './money.ts';

test('fmt keeps two decimals and every significant digit', () => {
  for (const [i, o] of [['25', '25.00'], ['25.3750000', '25.375'], ['1234567.5', '1,234,567.50'], ['0.0000001', '0.0000001'], ['0', '0.00'], ['100.1000000', '100.10']]) assert.equal(fmt(i), o);
});

test('quote matches the API fee table', () => {
  const q = (a: string, bps: number, f: string) => { const r = quote(a, bps, f)!; return [r.fee, r.gross]; };
  assert.deepEqual(q('100', 50, '0.25'), [toStroops('0.75'), toStroops('100.75')]);
  assert.deepEqual(q('100', 30, '0.10'), [toStroops('0.4'), toStroops('100.4')]);
  assert.deepEqual(q('0.0001', 50, '0'), [toStroops('0.0000005'), toStroops('0.0001005')]);
  assert.deepEqual(q('1000000', 50, '0.2500000'), [toStroops('5000.25'), toStroops('1005000.25')]);
});

test('quote rejects what the API rejects', () => {
  for (const bad of ['', '0', '-1', '1e5', 'abc', '1.12345678', '1000000.0000001', '12345678', '1,000']) assert.equal(quote(bad, 50, '0.25'), null, bad);
});

test('bpsToPercent', () => assert.deepEqual([50, 30, 100, 125, 0].map(bpsToPercent), ['0.5', '0.3', '1', '1.25', '0']));

test('countdown', () => assert.deepEqual([-5, 9_000, 249_000, 3_840_000, 183_600_000].map(countdown), ['0:00', '0:09', '4:09', '1h 04m', '2d 3h']));
