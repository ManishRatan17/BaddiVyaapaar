export type Direction = 'LENT' | 'BORROWED';

export type RatePeriod = 'MONTHLY' | 'ANNUAL';

export type InterestMethod = 'FLAT_SIMPLE' | 'REDUCING_SIMPLE';

export type DayCountConvention =
  | 'THIRTY_DAY_MONTH'
  | 'ACTUAL_365'
  | 'ACTUAL_ACTUAL';

export type LoanStatus =
  | 'DRAFT'
  | 'ACTIVE'
  | 'SETTLED'
  | 'WRITTEN_OFF'
  | 'CANCELLED';

export type PaymentMethod = 'CASH' | 'UPI' | 'BANK' | 'CHEQUE';

export type EventType =
  | 'OPENING_BALANCE'
  | 'DISBURSEMENT'
  | 'REPAYMENT'
  | 'FEE'
  | 'WAIVER'
  | 'WRITE_OFF'
  | 'REVERSAL';

export type AllocationComponent =
  | 'PRINCIPAL'
  | 'INTEREST'
  | 'FEE'
  | 'UNALLOCATED_CREDIT';

/** ISO calendar date string in local timezone, strictly YYYY-MM-DD */
export type LocalDate = string;

/**
 * Money amount in integer paise as BigInt.
 * Example: ₹50,000.00 = 5_000_000n paise.
 */
export type Paise = bigint;

/**
 * Effective interest rate in parts per million (1% = 10_000n, 1.5% = 15_000n).
 * Stored as BigInt to guarantee zero floating-point drift.
 */
export type RatePpm = bigint;

export interface RatePeriodChange {
  effectiveFrom: LocalDate;
  ratePpm: RatePpm;
  ratePeriod: RatePeriod;
}

export interface LoanTerms {
  calendarMonthProration?: boolean;
  id: string;
  direction: Direction;
  currency: 'INR';
  /** Original agreed principal in paise (used for FLAT_SIMPLE base if no disbursements override). */
  agreedPrincipalPaise: Paise;
  interestMethod: InterestMethod;
  dayCountConvention: DayCountConvention;
  /**
   * When true, the disbursement/start date accrues interest and the calculation/end date does not
   * (half-open interval [start, end), standard banking convention so 30-day cycle = 30 days).
   */
  includeStartDate: boolean;
  /** Ordered effective-dated rate periods; must have at least one entry. */
  ratePeriods: RatePeriodChange[];
}

export interface LedgerAllocation {
  loanId: string;
  component: AllocationComponent;
  amountPaise: Paise;
}

export interface LedgerEvent {
  id: string;
  type: EventType;
  effectiveDate: LocalDate;
  /** Optional UTC timestamp when the entry was recorded (used in detailed transaction log). */
  recordedAtUtc?: string;
  /** Optional reference to the event being reversed (immutable ledger rule). */
  reversesEventId?: string;
  paymentMethod?: PaymentMethod;
  referenceNo?: string;
  note?: string;
  allocations: LedgerAllocation[];
}

export interface InterestSegment {
  fromDate: LocalDate;
  toDate: LocalDate;
  days: number;
  basePrincipalPaise: Paise;
  ratePpm: RatePpm;
  ratePeriod: RatePeriod;
  accruedInterestPaise: Paise;
}

export interface LoanPosition {
  loanId: string;
  direction: Direction;
  asOfDate: LocalDate;
  /** Total principal disbursed (or opening balance principal). */
  principalDisbursedPaise: Paise;
  /** Total principal repaid or written off. */
  principalRepaidPaise: Paise;
  principalWrittenOffPaise: Paise;
  /** Current unpaid principal balance. */
  principalOutstandingPaise: Paise;
  /** Total interest accrued from ledger events up to asOfDate. */
  interestAccruedPaise: Paise;
  /** Interest actually collected (LENT) or paid (BORROWED). */
  interestPaidPaise: Paise;
  /** Interest explicitly waived. */
  interestWaivedPaise: Paise;
  /** Unpaid accrued interest = max(0, accrued - paid - waived). */
  interestUnpaidPaise: Paise;
  /** Excess credit if paid/waived exceeded accrued interest (e.g. after backdated repayment). */
  interestOverpaidCreditPaise: Paise;
  feesChargedPaise: Paise;
  feesPaidPaise: Paise;
  unallocatedCreditPaise: Paise;
  /** Total collectible/payable now = principalOutstanding + interestUnpaid + unpaidFees. */
  totalOutstandingPaise: Paise;
  /** Detailed calculation breakdown for auditability. */
  segments: InterestSegment[];
}

export interface PaymentWaterfallInput {
  totalPaymentPaise: Paise;
  feesDuePaise: Paise;
  interestDuePaise: Paise;
  principalOutstandingPaise: Paise;
  order?: readonly ('FEE' | 'INTEREST' | 'PRINCIPAL')[];
}

export interface PaymentWaterfallResult {
  feePaise: Paise;
  interestPaise: Paise;
  principalPaise: Paise;
  unallocatedCreditPaise: Paise;
}
