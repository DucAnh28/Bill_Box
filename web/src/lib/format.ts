import type { TransactionType } from '../types/api';

const VIETNAM_TZ = 'Asia/Ho_Chi_Minh';
const VIETNAM_OFFSET_MS = 7 * 60 * 60 * 1000;

const vndIntFormatter = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

export function formatVndInput(digits: string): string {
  return digits === '' ? '' : vndIntFormatter.format(BigInt(digits));
}

const dateTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VIETNAM_TZ,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const dateShortFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VIETNAM_TZ,
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/**
 * Formats an integer VND amount as a positive value with '.' grouping and ' ₫'.
 * Per GLOSSARY.md, direction is expressed separately by TransactionType or explicit sign.
 */
export function formatVnd(amount: number): string {
  const safeInt = Number.isFinite(amount) ? Math.abs(Math.trunc(amount)) : 0;
  return `${vndIntFormatter.format(safeInt)} ₫`;
}

/**
 * Formats a transaction amount with '+' (income) or '-' (expense).
 */
export function formatSignedVnd(amount: number, type: TransactionType): string {
  const prefix = type === 'income' ? '+' : '-';
  return `${prefix}${formatVnd(amount)}`;
}

/**
 * Formats a net cashflow integer VND value with explicit '+' or '-' when non-zero.
 */
export function formatSignedNetVnd(netVnd: number): string {
  const safeInt = Number.isFinite(netVnd) ? Math.trunc(netVnd) : 0;
  if (safeInt > 0) return `+${formatVnd(safeInt)}`;
  if (safeInt < 0) return `-${formatVnd(safeInt)}`;
  return formatVnd(0);
}

/**
 * Compact VND formatting for 6-month chart Y-axis labels.
 */
export function formatShortVnd(amount: number): string {
  const abs = Number.isFinite(amount) ? Math.abs(Math.trunc(amount)) : 0;
  if (abs === 0) return '0';
  if (abs >= 1_000_000_000) {
    const val = abs / 1_000_000_000;
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)} tỷ`;
  }
  if (abs >= 1_000_000) {
    const val = abs / 1_000_000;
    return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)} tr`;
  }
  if (abs >= 1_000) {
    return `${Math.round(abs / 1_000)} k`;
  }
  return `${abs}`;
}

/**
 * Parses a user-entered VND string and validates that it is a strictly positive integer (> 0).
 * Accepts optional spaces or thousands dots/commas (e.g. "65.000" or "65000") and rejects
 * negative numbers, zero, non-numeric characters, or malformed decimal inputs.
 */
export function parsePositiveVndInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Allow plain digits or grouped thousands with dots/commas/spaces, no negatives or letters.
  const normalized = trimmed.replace(/[\s.,]/g, '');
  if (!/^\d+$/.test(normalized)) {
    return null;
  }

  // Reject inputs that look like fractional decimals (e.g. "12.5" or "12,50").
  if (/[.,]\d{1,2}$/.test(trimmed)) {
    return null;
  }

  const value = Number(normalized);
  if (!Number.isSafeInteger(value) || value <= 0) {
    return null;
  }
  return value;
}

/**
 * Formats an RFC 3339 timestamp in Asia/Ho_Chi_Minh (UTC+7), e.g. "10/12/2026 09:15".
 */
export function formatDateTimeVi(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return dateTimeFormatter.format(d).replace(',', '');
}

/**
 * Formats an RFC 3339 timestamp compactly in Asia/Ho_Chi_Minh (UTC+7), e.g. "10/12 09:15".
 */
export function formatDateShortVi(isoString: string): string {
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  return dateShortFormatter.format(d).replace(',', '');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Converts an ISO timestamp (or now) into a "YYYY-MM-DDTHH:mm" value in UTC+7
 * suitable for <input type="datetime-local">.
 */
export function toVietnamDateTimeLocalValue(isoString?: string): string {
  const base = isoString ? new Date(isoString) : new Date();
  const valid = Number.isNaN(base.getTime()) ? new Date() : base;
  const vnMs = valid.getTime() + VIETNAM_OFFSET_MS;
  const shifted = new Date(vnMs);
  const year = shifted.getUTCFullYear();
  const month = pad2(shifted.getUTCMonth() + 1);
  const day = pad2(shifted.getUTCDate());
  const hour = pad2(shifted.getUTCHours());
  const minute = pad2(shifted.getUTCMinutes());
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

/**
 * Converts a "YYYY-MM-DDTHH:mm" value interpreted in Asia/Ho_Chi_Minh (UTC+7)
 * into an RFC 3339 timestamp string for the Go backend.
 */
export function fromVietnamDateTimeLocalValue(localValue: string): string {
  const trimmed = localValue.trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}:00+07:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(trimmed)) {
    return `${trimmed}+07:00`;
  }
  return new Date().toISOString();
}

/**
 * Returns the current month in Asia/Ho_Chi_Minh as "YYYY-MM".
 */
export function getCurrentVietnamMonth(): string {
  const vnNow = new Date(Date.now() + VIETNAM_OFFSET_MS);
  return `${vnNow.getUTCFullYear()}-${pad2(vnNow.getUTCMonth() + 1)}`;
}

/**
 * Shifts a "YYYY-MM" string by delta months (e.g. -1 or +1).
 */
export function shiftMonth(ym: string, delta: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return getCurrentVietnamMonth();
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const target = new Date(Date.UTC(year, monthIndex + delta, 1));
  return `${target.getUTCFullYear()}-${pad2(target.getUTCMonth() + 1)}`;
}

/**
 * Formats "YYYY-MM" as "Tháng 12/2026".
 */
export function formatMonthLabelVi(ym: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return ym;
  return `Tháng ${Number(match[2])}/${match[1]}`;
}

/**
 * Formats "YYYY-MM" as "T12" (compact chart X-axis label).
 */
export function formatMonthShortVi(ym: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return ym;
  return `T${Number(match[2])}`;
}

/**
 * Computes retention/savings rate (%) based strictly on confirmed totals.
 */
export function computeSavingsRate(confirmedIncomeVnd: number, confirmedExpenseVnd: number): number {
  if (confirmedIncomeVnd <= 0) return 0;
  const raw = Math.round(((confirmedIncomeVnd - confirmedExpenseVnd) / confirmedIncomeVnd) * 100);
  return Math.max(0, Math.min(100, raw));
}

/**
 * Extracts up to 2 uppercase initials from a display name for avatar badges.
 */
export function getInitials(displayName: string): string {
  const parts = displayName
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'BB';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/**
 * Formats full recipient bank + full account number without masking (per user preference).
 */
export function formatCounterpartyAccount(bank?: string, account?: string): string {
  const b = bank?.trim() ?? '';
  const a = account?.trim() ?? '';
  if (b && a) return `${b} · ${a}`;
  return a || b;
}
