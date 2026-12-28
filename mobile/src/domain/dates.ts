import type { LocalDate } from './types.ts';

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function parseLocalDate(date: LocalDate): {
  year: number;
  month: number;
  day: number;
} {
  const match = DATE_RE.exec(date);
  if (!match) {
    throw new Error(`Invalid LocalDate "${date}" (expected YYYY-MM-DD)`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12) {
    throw new Error(`Invalid month in LocalDate "${date}"`);
  }
  const maxDay = daysInMonth(year, month);
  if (day < 1 || day > maxDay) {
    throw new Error(`Invalid day in LocalDate "${date}"`);
  }
  return { year, month, day };
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function daysInYear(year: number): number {
  return isLeapYear(year) ? 366 : 365;
}

export function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

/** UTC midnight epoch day index for timezone-free calendar math. */
export function toEpochDay(date: LocalDate): number {
  const { year, month, day } = parseLocalDate(date);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

/** Signed difference (end - start) in exact calendar days. */
export function daysBetween(start: LocalDate, end: LocalDate): number {
  return toEpochDay(end) - toEpochDay(start);
}

export function compareLocalDate(a: LocalDate, b: LocalDate): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/**
 * Enforce that an actual money movement date (disbursement, top-up, repayment)
 * is strictly valid and NOT in the future.
 */
export function assertNotFutureDate(
  date: LocalDate,
  today: LocalDate,
  label = 'Date'
): void {
  parseLocalDate(date);
  parseLocalDate(today);
  if (compareLocalDate(date, today) > 0) {
    throw new Error(`${label} (${date}) cannot be in the future. Today is ${today}.`);
  }
}

export function addDays(date: LocalDate, deltaDays: number): LocalDate {
  const epochMs = toEpochDay(date) * 86_400_000 + deltaDays * 86_400_000;
  const d = new Date(epochMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Return the Indian Financial Year label for a date, e.g. "FY 2026-27". */
export function getIndianFinancialYear(date: LocalDate): string {
  const { year, month } = parseLocalDate(date);
  const startYear = month >= 4 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  return `FY ${startYear}-${endYearShort}`;
}

/** Split [start, end) at Dec 31 / Jan 1 boundaries for ACTUAL_ACTUAL day counting. */
export function splitByCalendarYear(
  start: LocalDate,
  end: LocalDate
): Array<{ from: LocalDate; to: LocalDate; year: number; days: number }> {
  if (compareLocalDate(start, end) >= 0) return [];
  const parts: Array<{ from: LocalDate; to: LocalDate; year: number; days: number }> = [];
  let cursor = start;

  while (compareLocalDate(cursor, end) < 0) {
    const { year } = parseLocalDate(cursor);
    const nextYearStart: LocalDate = `${year + 1}-01-01`;
    const segmentEnd = compareLocalDate(nextYearStart, end) < 0 ? nextYearStart : end;
    parts.push({
      from: cursor,
      to: segmentEnd,
      year,
      days: daysBetween(cursor, segmentEnd),
    });
    cursor = segmentEnd;
  }

  return parts;
}
