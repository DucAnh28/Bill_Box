import type { Transaction } from '../types/api';
import { toVietnamDateTimeLocalValue } from './format.ts';

export function groupJournal(transactions: Transaction[], groupBy: 'day' | 'category') {
  const result = new Map<string, Transaction[]>();
  for (const tx of transactions) {
    const key = groupBy === 'day' ? toVietnamDateTimeLocalValue(tx.occurredAt).slice(0, 10) : tx.categoryId ?? '';
    const group = result.get(key);
    if (group) group.push(tx);
    else result.set(key, [tx]);
  }
  return result;
}

export function journalTotal(rows: Transaction[]) {
  return rows.reduce((sum, tx) => sum + (tx.type === 'income' ? tx.amountVnd : -tx.amountVnd), 0);
}
