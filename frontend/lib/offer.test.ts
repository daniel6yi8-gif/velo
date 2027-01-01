import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decode, encode, fingerprint, matches, problem, span, total, type Offer } from './offer.ts';

const G = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const H = 'GABUFC4WHYU5TZFHRLAIUFI3GNVKC6FBCLZEOKOASE2SHHHYYMKYKJQZ';
const o: Offer = { v: 3, id: 'x1', expires: 1800000000, title: 'Logo — “v2” 🎨', details: '', payees: [{ name: 'Ada', address: G, amount: '1.5' }, { name: 'Sam', address: H, amount: '0.5' }], deliverSecs: 86400, reviewSecs: 60 };

test('round trip keeps every character', () => { assert.deepEqual(decode('#' + encode(o)), o); assert.equal(total(o), 20_000_000n); });
test('fingerprint changes when anything in the link changes', async () => {
  const a = await fingerprint(encode(o)), b = await fingerprint(encode({ ...o, title: o.title + '.' }));
  assert.notDeepEqual(a, b); assert.deepEqual(a, await fingerprint('#' + encode(o)));
});
test('locked terms must equal the offer exactly', () => {
  const job = { shares: [{ to: G, amount: 15_000_000n }, { to: H, amount: 5_000_000n }], deliver_secs: 86400n, review_secs: 60n };
  assert.equal(matches(job, o), true);
  assert.equal(matches({ ...job, shares: [{ to: G, amount: 1_500_000n }, job.shares[1]] }, o), false);
  assert.equal(matches({ ...job, shares: [job.shares[0]] }, o), false);
  assert.equal(matches({ ...job, shares: [{ to: H, amount: 15_000_000n }, job.shares[1]] }, o), false);
  assert.equal(matches({ ...job, deliver_secs: 1n }, o), false);
  assert.equal(matches({ ...job, review_secs: 61n }, o), false);
});
test('refuses hostile or broken links', () => {
  for (const s of ['', '#', '#!!', '#' + btoa('null'), '#' + btoa('{"v":3}'), encode({ ...o, v: 2 as 3 }), encode({ ...o, payees: [] }), encode({ ...o, payees: [{ ...o.payees[0], address: 'javascript:1' }] }), encode({ ...o, payees: [{ ...o.payees[0], amount: '-5' }] }), encode({ ...o, reviewSecs: 1 }), encode({ ...o, reviewSecs: 6 * 86400 }), encode({ ...o, expires: undefined as unknown as number }), encode({ ...o, expires: 1e300 }), encode({ ...o, deliverSecs: 'x' as unknown as number })]) assert.equal(decode(s), null, s.slice(0, 40));
  assert.match(problem({ ...o, payees: [{ ...o.payees[0], amount: '1000001' }] }) ?? '', /1,000,000/);
});
test('a mistyped address is caught before the link exists', () => {
  assert.equal(problem(o), null);
  for (const bad of [G.replace('47', '74'), G.slice(0, -1) + 'A', 'G' + 'A'.repeat(55)]) assert.match(problem({ ...o, payees: [{ ...o.payees[0], address: bad }] }) ?? '', /typos/);
});
test('a full class fits one award, and one more does not', () => {
  const of = (n: number) => ({ ...o, payees: Array.from({ length: n }, () => o.payees[0]) });
  assert.equal(problem(of(8)), null); assert.match(problem(of(9)) ?? '', /up to 8 people, the teacher included/);
});
test('time spans are never rounded', () => {
  assert.equal(span(216000), '2 days 12 hours'); assert.equal(span(90), '1 minute 30 seconds'); assert.equal(span(432000), '5 days'); assert.equal(span(60), '1 minute');
});
