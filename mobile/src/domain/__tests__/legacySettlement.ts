import type { LoanPosition, LoanStatus } from '../types.ts';

/**
 * Returns true when a loan is fully repaid and settled:
 * - Authoritative server status is `SETTLED`, OR
 * - Disbursed principal > 0 and principal + unpaid interest + total outstanding are all ₹0.
 *
 * Works identically for both LENT and BORROWED loans.
 */
export function isLoanSettled(
  status: LoanStatus,
  position: Pick<
    LoanPosition,
    | 'principalDisbursedPaise'
    | 'principalOutstandingPaise'
    | 'interestUnpaidPaise'
    | 'totalOutstandingPaise'
  >
): boolean {
  if (status === 'SETTLED') return true;
  if (position.principalDisbursedPaise <= 0n) return false;
  return (
    position.principalOutstandingPaise <= 0n &&
    position.interestUnpaidPaise <= 0n &&
    position.totalOutstandingPaise <= 0n
  );
}

/**
 * Derives the effective display/filtering status without mutating historical records.
 */
export function deriveLoanStatus(
  status: LoanStatus,
  position: Pick<
    LoanPosition,
    | 'principalDisbursedPaise'
    | 'principalOutstandingPaise'
    | 'interestUnpaidPaise'
    | 'totalOutstandingPaise'
  >
): LoanStatus {
  if (isLoanSettled(status, position)) return 'SETTLED';
  return status;
}
