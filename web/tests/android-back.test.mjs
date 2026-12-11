import test from 'node:test';
import assert from 'node:assert/strict';
import { androidBackDestination } from '../src/lib/androidBack.ts';

for (const tab of ['overview', 'ledger']) {
  for (const view of ['list', 'new', 'deposit-id']) {
    test(`Back from deposits (${tab}, ${view}) returns to ledger first`, () => {
      assert.equal(androidBackDestination(tab, view), 'ledger');
    });
  }
}
for (const tab of ['ledger', 'receipts', 'settings']) {
  test(`Back from ${tab} opens the overview tab`, () => {
    assert.equal(androidBackDestination(tab, null), 'overview');
  });
}
test('Back from the overview root exits', () => {
  assert.equal(androidBackDestination('overview', null), 'exit');
});
