import {compareLocalDate} from '../dates.ts';
import {computeLoanPosition,getActiveEvents} from './interestEngine.ts';
import {assertOnOrAfterDate,validateInterestRate} from '../validations.ts';
import type {LoanTerms,LoanStatus,LocalDate,LedgerEvent,RatePpm,RatePeriod} from '../types.ts';
export interface RatePeriodChangeValidationInput {
  terms: LoanTerms;
  startDate: LocalDate;
  status: LoanStatus;
  events: readonly LedgerEvent[];
  effectiveFrom: LocalDate;
  ratePpm: RatePpm;
  ratePeriod: RatePeriod;
  asOfDate: LocalDate;
}

/**
 * Validate a proposed interest rate change against loan status, bounds, duplicate dates,
 * backdated posted payments, and simulated historical positions before saving.
 */
export function validateRatePeriodChange(
  input: RatePeriodChangeValidationInput
): { ok: true; warning?: string } | { ok: false; error: string } {
  if (input.status !== 'ACTIVE') {
    return { ok: false, error: 'Cannot change interest rate on a closed or settled loan.' };
  }
  try {
    assertOnOrAfterDate(input.effectiveFrom, input.startDate, 'Rate change date', 'loan start date');
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid rate change date.' };
  }

  const rateCheck = validateInterestRate(input.ratePpm, input.ratePeriod);
  if (!rateCheck.ok) return rateCheck;

  if (input.terms.ratePeriods.some((rp) => rp.effectiveFrom === input.effectiveFrom)) {
    return { ok: false, error: `A rate period already exists on ${input.effectiveFrom}.` };
  }

  const activeEvents = getActiveEvents(input.events);
  const hasPaymentAfter = activeEvents.some(
    (ev) =>
      (ev.type === 'REPAYMENT' || ev.type === 'WAIVER' || ev.type === 'WRITE_OFF') &&
      compareLocalDate(ev.effectiveDate, input.effectiveFrom) > 0
  );
  if (hasPaymentAfter) {
    return {
      ok: false,
      error: `Cannot backdate rate change to ${input.effectiveFrom} because payments already exist after that date.`,
    };
  }

  const simulatedTerms: LoanTerms = {
    ...input.terms,
    ratePeriods: [
      ...input.terms.ratePeriods,
      {
        effectiveFrom: input.effectiveFrom,
        ratePpm: input.ratePpm,
        ratePeriod: input.ratePeriod,
      },
    ].sort((a, b) => compareLocalDate(a.effectiveFrom, b.effectiveFrom)),
  };

  const checkDates = new Set<LocalDate>([input.asOfDate, input.effectiveFrom]);
  for (const ev of activeEvents) {
    if (compareLocalDate(ev.effectiveDate, input.effectiveFrom) >= 0) {
      checkDates.add(ev.effectiveDate);
    }
  }

  try {
    for (const checkDate of Array.from(checkDates).sort(compareLocalDate)) {
      const pos = computeLoanPosition(simulatedTerms, input.events, checkDate);
      if (pos.interestOverpaidCreditPaise > 0n) {
        return {
          ok: false,
          error: `Rate change on ${input.effectiveFrom} would leave existing interest overpaid as of ${checkDate}.`,
        };
      }
    }
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Rate change would invalidate loan history.',
    };
  }

  return rateCheck;
}
