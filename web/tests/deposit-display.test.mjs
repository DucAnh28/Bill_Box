import assert from 'node:assert/strict';
import { test } from 'node:test';
import { activeDepositPrincipal } from '../src/lib/deposits.ts';
import { formatVndInput } from '../src/lib/format.ts';

test('current deposit balance includes open terms, including those awaiting a maturity decision', () => {
  assert.equal(activeDepositPrincipal([]), 0);
  assert.equal(activeDepositPrincipal([
    { principal: 2500000, decision: '' },
    { principal: 100000, decision: 'close' },
    { principal: 500000, decision: 'compound' },
    { principal: 525000, decision: '' },
    { principal: 400000, decision: 'principal' },
  ]), 3025000);
});

test('VND entry groups whole đồng and preserves empty, zero and oversized values', () => {
  for (const [digits, expected] of [
    ['', ''], ['0', '0'], ['1000', '1.000'], ['2500000', '2.500.000'],
    ['999999999999', '999.999.999.999'], ['1000000000000', '1.000.000.000.000'],
    ['12345678901234567', '12.345.678.901.234.567'],
  ]) assert.equal(formatVndInput(digits), expected);
});
