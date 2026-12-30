import {
  addDays,
  compareLocalDate,
  daysBetween,
  daysInYear,
  daysInMonth,
  parseLocalDate,
  splitByCalendarYear,
} from './dates.ts';
import { formatINR } from './money.ts';
import type {
  InterestSegment,
  LedgerEvent,
  LoanPosition,
  LoanTerms,
  LocalDate,
  Paise,
  PaymentWaterfallInput,
  PaymentWaterfallResult,
  RatePeriodChange,
} from './types.ts';

/** 1% = 10_000n, so 100% = 1_000_000n */
const RATE_DENOMINATOR = 1_000_000n;
/** High-precision intermediate scale to avoid premature rounding across segments. */
const PRECISION_SCALE = 1_000_000n * 377580n * 365n * 366n * 360n;

function roundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    throw new Error('Denominator must be positive');
  }
  if (numerator <= 0n) return 0n;
  return (numerator * 2n + denominator) / (2n * denominator);
}

/**
 * Exclude reversed event IDs and their reversal events while keeping the underlying
 * ledger array immutable.
 */
export function getActiveEvents(events: readonly LedgerEvent[]): LedgerEvent[] {
  const reversedIds = new Set<string>();
  for (const event of events) {
    if (event.type === 'REVERSAL' && event.reversesEventId) {
      reversedIds.add(event.reversesEventId);
    }
  }
  return events.filter(
    (event) => event.type !== 'REVERSAL' && !reversedIds.has(event.id)
  );
}

function getActiveRatePeriod(
  ratePeriods: readonly RatePeriodChange[],
  onDate: LocalDate
): RatePeriodChange | null {
  let active: RatePeriodChange | null = null;
  for (const period of ratePeriods) {
    if (compareLocalDate(period.effectiveFrom, onDate) <= 0) {
      if (!active || compareLocalDate(period.effectiveFrom, active.effectiveFrom) >= 0) {
        active = period;
      }
    }
  }
  return active;
}

function computeScaledInterestForSlice(
  principalPaise: Paise,
  rate: RatePeriodChange,
  fromDate: LocalDate,
  toDate: LocalDate,
  terms: LoanTerms
): bigint {
  if (principalPaise <= 0n || rate.ratePpm <= 0n) return 0n;
  const totalDays = daysBetween(fromDate, toDate);
  if (totalDays <= 0) return 0n;
  if (terms.calendarMonthProration && rate.ratePeriod==='MONTHLY') {
    const elapsed=(date:string)=>{
      const {year,month,day}=parseLocalDate(date);
      return BigInt(year*12+month)*377580n+BigInt(day-1)*(377580n/BigInt(daysInMonth(year,month)));
    };
    return principalPaise*rate.ratePpm*(elapsed(toDate)-elapsed(fromDate))*
      (PRECISION_SCALE/(377580n*RATE_DENOMINATOR));
  }

  if (terms.dayCountConvention === 'THIRTY_DAY_MONTH') {
    const periodDays = rate.ratePeriod === 'MONTHLY' ? 30n : 360n;
    const numerator = principalPaise * rate.ratePpm * BigInt(totalDays) * PRECISION_SCALE;
    const denominator = RATE_DENOMINATOR * periodDays;
    return numerator / denominator;
  }

  if (terms.dayCountConvention === 'ACTUAL_365') {
    const numerator =
      principalPaise *
      rate.ratePpm *
      BigInt(totalDays) *
      (rate.ratePeriod === 'MONTHLY' ? 12n : 1n) *
      PRECISION_SCALE;
    const denominator = RATE_DENOMINATOR * 365n;
    return numerator / denominator;
  }

  // ACTUAL_ACTUAL: split across calendar year boundaries so leap years use 366.
  const yearSlices = splitByCalendarYear(fromDate, toDate);
  let totalScaled = 0n;
  for (const slice of yearSlices) {
    const yearDays = BigInt(daysInYear(slice.year));
    const numerator =
      principalPaise *
      rate.ratePpm *
      BigInt(slice.days) *
      (rate.ratePeriod === 'MONTHLY' ? 12n : 1n) *
      PRECISION_SCALE;
    const denominator = RATE_DENOMINATOR * yearDays;
    totalScaled += numerator / denominator;
  }
  return totalScaled;
}

/**
 * Deterministically compute a loan's full position as of `asOfDate` directly from
 * immutable ledger events and effective-dated rate periods (no stale cache).
 */
export function computeLoanPosition(
  terms: LoanTerms,
  allEvents: readonly LedgerEvent[],
  asOfDate: LocalDate
): LoanPosition {
  if (terms.ratePeriods.length === 0) {
    throw new Error(`Loan "${terms.id}" must have at least one rate period.`);
  }

  const activeEvents = getActiveEvents(allEvents)
    .filter((event) => compareLocalDate(event.effectiveDate, asOfDate) <= 0)
    .sort((a, b) => compareLocalDate(a.effectiveDate, b.effectiveDate));

  let principalDisbursedPaise = 0n;
  let principalRepaidPaise = 0n;
  let principalWrittenOffPaise = 0n;
  let interestPaidPaise = 0n;
  let interestWaivedPaise = 0n;
  let feesChargedPaise = 0n;
  let feesPaidPaise = 0n;
  let unallocatedCreditPaise = 0n;

  // Map date -> principal delta for segment generation.
  const principalDeltas = new Map<LocalDate, { added: Paise; reduced: Paise }>();

  const recordPrincipalDelta = (date: LocalDate, added: Paise, reduced: Paise) => {
    const existing = principalDeltas.get(date) ?? { added: 0n, reduced: 0n };
    existing.added += added;
    existing.reduced += reduced;
    principalDeltas.set(date, existing);
  };

  for (const event of activeEvents) {
    for (const alloc of event.allocations) {
      if (alloc.loanId !== terms.id) continue;
      if (alloc.amountPaise < 0n) {
        throw new Error(`Negative allocation on event "${event.id}" is forbidden.`);
      }

      switch (event.type) {
        case 'OPENING_BALANCE':
        case 'DISBURSEMENT':
          if (alloc.component === 'PRINCIPAL') {
            principalDisbursedPaise += alloc.amountPaise;
            recordPrincipalDelta(event.effectiveDate, alloc.amountPaise, 0n);
          } else if (alloc.component === 'INTEREST') {
            // Historical accrued interest already unpaid at opening balance can be tracked via fees/seed if needed.
            // Kept explicit and separate from collected interest.
          } else if (alloc.component === 'FEE') {
            feesChargedPaise += alloc.amountPaise;
          }
          break;
        case 'REPAYMENT':
          if (alloc.component === 'PRINCIPAL') {
            principalRepaidPaise += alloc.amountPaise;
            recordPrincipalDelta(event.effectiveDate, 0n, alloc.amountPaise);
          } else if (alloc.component === 'INTEREST') {
            interestPaidPaise += alloc.amountPaise;
          } else if (alloc.component === 'FEE') {
            feesPaidPaise += alloc.amountPaise;
          } else if (alloc.component === 'UNALLOCATED_CREDIT') {
            unallocatedCreditPaise += alloc.amountPaise;
          }
          break;
        case 'FEE':
          if (alloc.component === 'FEE') {
            feesChargedPaise += alloc.amountPaise;
          }
          break;
        case 'WAIVER':
          if (alloc.component === 'INTEREST') {
            interestWaivedPaise += alloc.amountPaise;
          } else if (alloc.component === 'FEE') {
            feesPaidPaise += alloc.amountPaise;
          }
          break;
        case 'WRITE_OFF':
          if (alloc.component === 'PRINCIPAL') {
            principalWrittenOffPaise += alloc.amountPaise;
            recordPrincipalDelta(event.effectiveDate, 0n, alloc.amountPaise);
          } else if (alloc.component === 'INTEREST') {
            interestWaivedPaise += alloc.amountPaise;
          }
          break;
        case 'REVERSAL':
          break;
      }
    }
  }

  // Collect all sorted boundary dates for segmented interest calculation.
  const boundarySet = new Set<LocalDate>();
  for (const date of principalDeltas.keys()) {
    boundarySet.add(date);
  }
  for (const rate of terms.ratePeriods) {
    if (compareLocalDate(rate.effectiveFrom, asOfDate) < 0) {
      boundarySet.add(rate.effectiveFrom);
    }
  }
  boundarySet.add(asOfDate);

  const boundaries = Array.from(boundarySet).sort(compareLocalDate);
  const effectiveEnd = terms.includeStartDate ? asOfDate : addDays(asOfDate, 1);

  let runningDisbursed = 0n;
  let runningReduced = 0n;
  let totalInterestScaled = 0n;
  const segments: InterestSegment[] = [];

  for (let i = 0; i < boundaries.length; i++) {
    const start = boundaries[i];
    const delta = principalDeltas.get(start);
    if (delta) {
      runningDisbursed += delta.added;
      runningReduced += delta.reduced;
    }

    const nextBoundary = i + 1 < boundaries.length ? boundaries[i + 1] : effectiveEnd;
    if (compareLocalDate(start, nextBoundary) >= 0) continue;

    // Never accrue past effectiveEnd.
    const segmentEnd =
      compareLocalDate(nextBoundary, effectiveEnd) > 0 ? effectiveEnd : nextBoundary;
    const days = daysBetween(start, segmentEnd);
    if (days <= 0) continue;

    const rate = getActiveRatePeriod(terms.ratePeriods, start);
    if (!rate) continue;

    const basePrincipalPaise =
      terms.interestMethod === 'FLAT_SIMPLE'
        ? runningDisbursed > 0n
          ? runningDisbursed
          : terms.agreedPrincipalPaise
        : runningDisbursed - runningReduced;

    const safeBase = basePrincipalPaise > 0n ? basePrincipalPaise : 0n;
    if (safeBase === 0n) continue;

    const sliceScaled = computeScaledInterestForSlice(
      safeBase,
      rate,
      start,
      segmentEnd,
      terms
    );
    totalInterestScaled += sliceScaled;

    segments.push({
      fromDate: start,
      toDate: segmentEnd,
      days,
      basePrincipalPaise: safeBase,
      ratePpm: rate.ratePpm,
      ratePeriod: rate.ratePeriod,
      accruedInterestPaise: roundHalfUp(sliceScaled, PRECISION_SCALE),
    });
  }

  const interestAccruedPaise = roundHalfUp(totalInterestScaled, PRECISION_SCALE);
  const principalOutstandingPaise =
    principalDisbursedPaise - principalRepaidPaise - principalWrittenOffPaise;
  const settledInterest = interestPaidPaise + interestWaivedPaise;
  const interestUnpaidPaise =
    interestAccruedPaise > settledInterest ? interestAccruedPaise - settledInterest : 0n;
  const interestOverpaidCreditPaise =
    settledInterest > interestAccruedPaise ? settledInterest - interestAccruedPaise : 0n;
  const unpaidFeesPaise =
    feesChargedPaise > feesPaidPaise ? feesChargedPaise - feesPaidPaise : 0n;

  return {
    loanId: terms.id,
    direction: terms.direction,
    asOfDate,
    principalDisbursedPaise,
    principalRepaidPaise,
    principalWrittenOffPaise,
    principalOutstandingPaise: principalOutstandingPaise > 0n ? principalOutstandingPaise : 0n,
    interestAccruedPaise,
    interestPaidPaise,
    interestWaivedPaise,
    interestUnpaidPaise,
    interestOverpaidCreditPaise,
    feesChargedPaise,
    feesPaidPaise,
    unallocatedCreditPaise,
    totalOutstandingPaise:
      (principalOutstandingPaise > 0n ? principalOutstandingPaise : 0n) +
      interestUnpaidPaise +
      unpaidFeesPaise,
    segments,
  };
}

/**
 * Allocate a lump-sum payment using a configurable waterfall.
 * Default order: FEE -> INTEREST -> PRINCIPAL -> UNALLOCATED_CREDIT.
 */
export function allocatePaymentWaterfall(
  input: PaymentWaterfallInput
): PaymentWaterfallResult {
  if (input.totalPaymentPaise < 0n) {
    throw new Error('Payment amount cannot be negative.');
  }
  const order = input.order ?? (['FEE', 'INTEREST', 'PRINCIPAL'] as const);
  let remaining = input.totalPaymentPaise;
  let feePaise = 0n;
  let interestPaise = 0n;
  let principalPaise = 0n;

  for (const step of order) {
    if (remaining <= 0n) break;
    if (step === 'FEE' && input.feesDuePaise > 0n) {
      const take = remaining < input.feesDuePaise ? remaining : input.feesDuePaise;
      feePaise += take;
      remaining -= take;
    } else if (step === 'INTEREST' && input.interestDuePaise > 0n) {
      const take = remaining < input.interestDuePaise ? remaining : input.interestDuePaise;
      interestPaise += take;
      remaining -= take;
    } else if (step === 'PRINCIPAL' && input.principalOutstandingPaise > 0n) {
      const take =
        remaining < input.principalOutstandingPaise
          ? remaining
          : input.principalOutstandingPaise;
      principalPaise += take;
      remaining -= take;
    }
  }

  return {
    feePaise,
    interestPaise,
    principalPaise,
    unallocatedCreditPaise: remaining,
  };
}

export interface RepaymentValidationInput {
  principalPaise: Paise;
  interestPaise: Paise;
  feePaise: Paise;
  unallocatedCreditPaise?: Paise;
}

export type RepaymentValidationResult =
  | {
      ok: true;
      totalPaymentPaise: Paise;
      maxPayablePaise: Paise;
      remainingAfterPaymentPaise: Paise;
    }
  | {
      ok: false;
      error: string;
      maxPayablePaise: Paise;
    };

/**
 * Strictly validate a repayment against the loan's current outstanding balance.
 * Prevents overpaying total due (principal + unpaid accrued interest + unpaid fees)
 * or any individual component while allowing partial repayments cleanly.
 */
export function validateRepaymentAgainstPosition(
  position: LoanPosition,
  input: RepaymentValidationInput
): RepaymentValidationResult {
  const unpaidFeesPaise =
    position.feesChargedPaise > position.feesPaidPaise
      ? position.feesChargedPaise - position.feesPaidPaise
      : 0n;

  const maxPayablePaise =
    position.principalOutstandingPaise +
    position.interestUnpaidPaise +
    unpaidFeesPaise;

  const extraCredit = input.unallocatedCreditPaise ?? 0n;
  if (
    input.principalPaise < 0n ||
    input.interestPaise < 0n ||
    input.feePaise < 0n ||
    extraCredit < 0n
  ) {
    return {
      ok: false,
      error: 'Repayment amounts cannot be negative.',
      maxPayablePaise,
    };
  }

  const totalPaymentPaise =
    input.principalPaise + input.interestPaise + input.feePaise + extraCredit;

  if (totalPaymentPaise <= 0n) {
    return {
      ok: false,
      error: 'Enter a repayment amount greater than ₹0.',
      maxPayablePaise,
    };
  }

  if (maxPayablePaise === 0n) {
    return {
      ok: false,
      error: 'This loan has ₹0 outstanding. No repayment is due.',
      maxPayablePaise,
    };
  }

  if (totalPaymentPaise > maxPayablePaise) {
    return {
      ok: false,
      error: `Repayment of ${formatINR(totalPaymentPaise)} exceeds the total amount due (${formatINR(
        maxPayablePaise
      )}).`,
      maxPayablePaise,
    };
  }

  if (input.feePaise > unpaidFeesPaise) {
    return {
      ok: false,
      error: `Fee repayment (${formatINR(input.feePaise)}) exceeds unpaid fees (${formatINR(
        unpaidFeesPaise
      )}).`,
      maxPayablePaise,
    };
  }

  if (input.interestPaise > position.interestUnpaidPaise) {
    return {
      ok: false,
      error: `Interest repayment (${formatINR(
        input.interestPaise
      )}) exceeds unpaid accrued interest (${formatINR(position.interestUnpaidPaise)}).`,
      maxPayablePaise,
    };
  }

  if (input.principalPaise > position.principalOutstandingPaise) {
    return {
      ok: false,
      error: `Principal repayment (${formatINR(
        input.principalPaise
      )}) exceeds outstanding principal (${formatINR(position.principalOutstandingPaise)}).`,
      maxPayablePaise,
    };
  }

  return {
    ok: true,
    totalPaymentPaise,
    maxPayablePaise,
    remainingAfterPaymentPaise: maxPayablePaise - totalPaymentPaise,
  };
}

/** Strict 2-minute window allowed for reversing a newly recorded transaction. */
export const REVERSAL_WINDOW_MS = 2 * 60 * 1000;

/** Remaining reversal time in ms (0 if expired or timestamp missing/invalid). */
export function getReversalRemainingMs(
  recordedAtUtc: string | undefined,
  nowMs = Date.now()
): number {
  if (!recordedAtUtc) return 0;
  const recordedMs = Date.parse(recordedAtUtc);
  if (Number.isNaN(recordedMs)) return 0;
  const elapsed = nowMs - recordedMs;
  if (elapsed < 0) return REVERSAL_WINDOW_MS;
  return Math.max(0, REVERSAL_WINDOW_MS - elapsed);
}

/** Returns true only within 2 minutes of when the transaction was recorded. */
export function canReverseEvent(
  recordedAtUtc: string | undefined,
  nowMs = Date.now()
): boolean {
  return getReversalRemainingMs(recordedAtUtc, nowMs) > 0;
}
