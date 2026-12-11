import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeSpendingRate } from '../src/lib/format.ts';

test('monthly spending is a share of confirmed income and can exceed 100%', () => {
  assert.equal(computeSpendingRate(24800000, 14400000)?.toLocaleString('vi-VN', {maximumFractionDigits: 1}), '58,1');
  assert.equal(computeSpendingRate(100, 125), 125);
  assert.equal(computeSpendingRate(100, 100), 100);
  assert.equal(computeSpendingRate(100, 0), 0);
});

test('a month without income has no spending percentage, even with confirmed expenses', () => {
  assert.equal(computeSpendingRate(0, 0), null);
  assert.equal(computeSpendingRate(0, 200000), null);
});
