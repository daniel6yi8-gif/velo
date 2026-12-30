import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decode, encode, fingerprint, matches, problem, total, type Offer } from './offer.ts';

const G = 'G' + 'A'.repeat(55);
const o: Offer = { v: 1, title: 'Logo — “v2” 🎨', details: '', payees: [{ name: 'Ada', address: G, amount: '1.5' }, { name: 'Sam', address: G, amount: '0.5' }], deliverBy: 1800000000, reviewSecs: 60 };

test('round trip keeps every character', () => { assert.deepEqual(decode('#' + encode(o)), o); assert.equal(total(o), 20_000_000n); });
test('fingerprint changes when anything in the link changes', async () => {
  const a = await fingerprint(encode(o)), b = await fingerprint(encode({ ...o, title: o.title + '.' }));
  assert.notDeepEqual(a, b); assert.deepEqual(a, await fingerprint('#' + encode(o)));
});
test('locked terms must equal the offer exactly', () => {
  const job = { shares: [{ to: G, amount: 15_000_000n }, { to: G, amount: 5_000_000n }], deliver_by: 1800000000n, review_secs: 60n };
  assert.equal(matches(job, o), true);
  assert.equal(matches({ ...job, shares: [{ to: G, amount: 1_500_000n }, job.shares[1]] }, o), false);
  assert.equal(matches({ ...job, shares: [job.shares[0]] }, o), false);
  assert.equal(matches({ ...job, shares: [{ to: 'G' + 'B'.repeat(55), amount: 15_000_000n }, job.shares[1]] }, o), false);
  assert.equal(matches({ ...job, deliver_by: 1n }, o), false);
  assert.equal(matches({ ...job, review_secs: 61n }, o), false);
});
test('refuses hostile or broken links', () => {
  for (const s of ['', '#', '#!!', '#' + btoa('null'), '#' + btoa('{"v":1}'), encode({ ...o, v: 2 as 1 }), encode({ ...o, payees: [] }), encode({ ...o, payees: [{ ...o.payees[0], address: 'javascript:1' }] }), encode({ ...o, payees: [{ ...o.payees[0], amount: '-5' }] }), encode({ ...o, reviewSecs: 1 }), encode({ ...o, deliverBy: 'x' as unknown as number })]) assert.equal(decode(s), null, s.slice(0, 40));
  assert.match(problem({ ...o, payees: [{ ...o.payees[0], amount: '1000001' }] }) ?? '', /1,000,000/);
});
