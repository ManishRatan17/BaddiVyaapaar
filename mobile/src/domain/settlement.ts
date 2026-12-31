import type { LoanPosition, LoanStatus } from './types.ts';

export function isLoanSettled(
  status: LoanStatus,
  _position: Pick<
    LoanPosition,
    | 'principalDisbursedPaise'
    | 'principalOutstandingPaise'
    | 'interestUnpaidPaise'
    | 'totalOutstandingPaise'
  >
): boolean {
  return status === 'SETTLED';
}
