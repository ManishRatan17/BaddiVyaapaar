import { compareLocalDate, parseLocalDate } from './dates.ts';
import { getActiveEvents } from './events.ts';
import { formatINR } from './money.ts';
import type {
  LedgerEvent,
  LoanStatus,
  LoanTerms,
  LocalDate,
  Paise,
  RatePeriod,
  RatePpm,
} from './types.ts';

/** Threshold requiring a quick typo-check confirmation (₹10,00,000). */
export const LARGE_AMOUNT_THRESHOLD_PAISE: Paise = 10_00_000_00n;

/** Max allowed rate per period (100% = 1_000_000n RatePpm). */
export const MAX_RATE_PPM: RatePpm = 1_000_000n;

/** High-rate typo warning thresholds. */
export const HIGH_MONTHLY_RATE_WARNING_PPM: RatePpm = 100_000n; // 10%/mo
export const HIGH_ANNUAL_RATE_WARNING_PPM: RatePpm = 600_000n; // 60%/yr

/**
 * Ensure a date (payment, top-up, rate change) is valid and not before a minimum date
 * (such as the loan's start/disbursement date).
 */
export function assertOnOrAfterDate(
  date: LocalDate,
  minDate: LocalDate,
  label: string,
  minLabel: string
): void {
  parseLocalDate(date);
  parseLocalDate(minDate);
  if (compareLocalDate(date, minDate) < 0) {
    throw new Error(`${label} (${date}) cannot be before ${minLabel} (${minDate}).`);
  }
}

export function validateInterestRate(
  ratePpm: RatePpm,
  ratePeriod: RatePeriod
): { ok: true; warning?: string } | { ok: false; error: string } {
  if (ratePpm < 0n) {
    return { ok: false, error: 'Interest rate cannot be negative.' };
  }
  if (ratePpm > MAX_RATE_PPM) {
    return {
      ok: false,
      error: `Interest rate cannot exceed 100% per ${ratePeriod === 'MONTHLY' ? 'month' : 'year'}.`,
    };
  }
  if (ratePeriod === 'MONTHLY' && ratePpm > HIGH_MONTHLY_RATE_WARNING_PPM) {
    return {
      ok: true,
      warning: 'This monthly rate is above 10%/mo (over 120%/yr). Please confirm it is not a typo.',
    };
  }
  if (ratePeriod === 'ANNUAL' && ratePpm > HIGH_ANNUAL_RATE_WARNING_PPM) {
    return {
      ok: true,
      warning: 'This annual rate is above 60%/yr. Please confirm it is not a typo.',
    };
  }
  return { ok: true };
}

export function isLargeAmount(amountPaise: Paise): boolean {
  return amountPaise >= LARGE_AMOUNT_THRESHOLD_PAISE;
}

/**
 * Normalize and validate an optional Indian mobile number (10 digits starting with 6-9,
 * optional +91 / 91 prefix, spaces, or dashes).
 */
export function validateIndianPhone(
  rawPhone: string | undefined
): { ok: true; normalized?: string } | { ok: false; error: string } {
  if (!rawPhone || rawPhone.trim().length === 0) {
    return { ok: true, normalized: undefined };
  }
  let digits = rawPhone.replace(/[\s\-()]/g, '');
  if (digits.startsWith('+91')) digits = digits.slice(3);
  else if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);

  if (!/^[6-9]\d{9}$/.test(digits)) {
    return {
      ok: false,
      error: 'Enter a valid 10-digit Indian mobile number (starts with 6, 7, 8, or 9).',
    };
  }
  return { ok: true, normalized: digits };
}

export function findDuplicatePerson(
  name: string,
  normalizedPhone: string | undefined,
  existingPeople: ReadonlyArray<{ name: string; phone: string | null }>
): { reason: string } | null {
  const targetName = name.trim().toLowerCase();
  for (const p of existingPeople) {
    if (p.name.trim().toLowerCase() === targetName) {
      return { reason: `A person named "${p.name}" already exists.` };
    }
    if (normalizedPhone && p.phone && p.phone.replace(/\D/g, '').endsWith(normalizedPhone)) {
      return { reason: `Phone number ${normalizedPhone} is already saved under "${p.name}".` };
    }
  }
  return null;
}

export function findDuplicateReference(
  referenceNo: string | undefined,
  events: readonly LedgerEvent[]
): LedgerEvent | null {
  if (!referenceNo || referenceNo.trim().length === 0) return null;
  const target = referenceNo.trim().toLowerCase();
  for (const ev of getActiveEvents(events)) {
    if (ev.referenceNo && ev.referenceNo.trim().toLowerCase() === target) {
      return ev;
    }
  }
  return null;
}

export interface PersonLoanBalanceCheck {
  status: LoanStatus;
  totalOutstandingPaise: Paise;
  principalOutstandingPaise: Paise;
  interestUnpaidPaise: Paise;
}

/**
 * Strictly block deleting a person if they have ANY due balance or ongoing active loan.
 */
export function canDeletePerson(
  personName: string,
  loans: readonly PersonLoanBalanceCheck[]
): { ok: true } | { ok: false; error: string } {
  const dueLoans = loans.filter((l) => l.totalOutstandingPaise > 0n);
  if (dueLoans.length > 0) {
    const totalDue = dueLoans.reduce((sum, l) => sum + l.totalOutstandingPaise, 0n);
    return {
      ok: false,
      error: `Cannot delete ${personName}: ${formatINR(totalDue)} is still due across ${dueLoans.length} ${
        dueLoans.length === 1 ? 'loan' : 'loans'
      }. Settle all balances first.`,
    };
  }

  const activeLoans = loans.filter((l) => l.status === 'ACTIVE');
  if (activeLoans.length > 0) {
    return {
      ok: false,
      error: `Cannot delete ${personName}: they still have ${activeLoans.length} active ongoing ${
        activeLoans.length === 1 ? 'loan' : 'loans'
      }.`,
    };
  }

  return { ok: true };
}
