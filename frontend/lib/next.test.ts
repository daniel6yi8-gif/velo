import assert from 'node:assert/strict';
import { test } from 'node:test';
import { safeNext } from './next.ts';

const O = 'https://velo.test';
test('keeps dashboard paths', () => assert.equal(safeNext('/dashboard/payouts?x=1', O), '/dashboard/payouts?x=1'));
test('anything else goes to the dashboard', () => {
  for (const bad of [null, '', '/dashboard/..//evil.example', '/dashboard/%2e%2e//evil.example', '//evil.example/dashboard', 'https://evil.example/dashboard', '/dashboard\\..\\\\evil.example', '/dashboardx', 'javascript:alert(1)', '/pay/1'])
    assert.equal(safeNext(bad, O), '/dashboard', String(bad));
});
