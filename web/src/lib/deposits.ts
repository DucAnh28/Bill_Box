export interface DepositTerm {
  bank: string;
  principal: number;
  rateBps: number;
  start: string;
  maturity: string;
}
export type Decision = 'compound' | 'principal' | 'close';
export interface Deposit extends DepositTerm {
  id: string;
  reminderId: number;
  decision: Decision | '';
  actualInterest: number | null;
}
export const maxVnd = 999999999999;

export function activeDepositPrincipal(books: Deposit[]): number {
  return books.reduce((total, book) => total + (book.decision ? 0 : book.principal), 0);
}
export function depositDay(now = new Date()) {
  return new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 10);
}
export function estimatedInterest(term: DepositTerm) {
  const days = (Date.parse(term.maturity) - Date.parse(term.start)) / 86400000;
  if (
    !Number.isSafeInteger(days) ||
    days <= 0 ||
    !Number.isSafeInteger(term.principal) ||
    !Number.isSafeInteger(term.rateBps)
  )
    return 0;
  // Round once to the nearest VND, including for large balances and long terms.
  return Number(
    (BigInt(term.principal) * BigInt(term.rateBps) * BigInt(days) + 1825000n) /
      3650000n,
  );
}
