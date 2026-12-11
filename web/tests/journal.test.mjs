import assert from 'node:assert/strict';
import test from 'node:test';
import { groupJournal, journalTotal } from '../src/lib/journal.ts';

test('filtered pages group across midnight in Vietnam and total signed uncategorized amounts', () => {
  const first = [{ id: 'a', occurredAt: '2026-12-11T17:00:00Z', categoryId: null, type: 'income', amountVnd: 90 }];
  const second = [
    { id: 'b', occurredAt: '2026-12-11T16:59:59Z', categoryId: null, type: 'expense', amountVnd: 25 },
    { id: 'c', occurredAt: '2026-12-11T15:00:00Z', categoryId: 'food', type: 'expense', amountVnd: 10 },
  ];
  const rows = [...first, ...second];
  const days = groupJournal(rows, 'day');
  assert.deepEqual([...days.keys()], ['2026-12-12', '2026-12-11']);
  assert.deepEqual(days.get('2026-12-11'), second);
  const categories = groupJournal(rows, 'category');
  assert.equal(journalTotal(categories.get('')), 65);
  assert.equal(journalTotal(categories.get('food')), -10);
  assert.deepEqual([...groupJournal(rows.filter(row => row.type === 'income'), 'category').values()], [first]);
});
