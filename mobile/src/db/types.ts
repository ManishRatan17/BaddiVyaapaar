import type {
  AllocationComponent,
  DayCountConvention,
  Direction,
  EventType,
  InterestMethod,
  LoanStatus,
  LocalDate,
  Paise,
  PaymentMethod,
  RatePeriod,
  RatePpm,
} from '../domain/types.ts';

export type SqlValue = string | number | bigint | null;

export interface SqlExecutor {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<void>;
  all<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  get<T>(sql: string, params?: readonly SqlValue[]): Promise<T | null>;
  withTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
}

export interface PersonRecord {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  archived: boolean;
  deletedAtUtc: string | null;
  version: number;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export type AccountType = 'CASH' | 'BANK' | 'UPI' | 'WALLET';

export interface AccountRecord {
  id: string;
  name: string;
  type: AccountType;
  openingBalancePaise: Paise;
  archived: boolean;
  deletedAtUtc: string | null;
  version: number;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface CreateAccountInput {
  id: string;
  name: string;
  type: AccountType;
  openingBalancePaise: Paise;
}

export interface CreatePersonInput {
  id: string;
  name: string;
  phone?: string;
  address?: string;
  notes?: string;
}

export interface LoanRecord {
  calendarMonthProration?: boolean;
  id: string;
  personId: string;
  direction: Direction;
  status: LoanStatus;
  currency: 'INR';
  agreedPrincipalPaise: Paise;
  interestMethod: InterestMethod;
  dayCountConvention: DayCountConvention;
  includeStartDate: boolean;
  startDate: LocalDate;
  maturityDate: LocalDate | null;
  notes: string | null;
  deletedAtUtc: string | null;
  version: number;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface CreateLoanInput {
  id: string;
  personId: string;
  direction: Direction;
  agreedPrincipalPaise: Paise;
  interestMethod: InterestMethod;
  dayCountConvention: DayCountConvention;
  includeStartDate?: boolean;
  startDate: LocalDate;
  maturityDate?: LocalDate;
  initialRatePpm: RatePpm;
  initialRatePeriod: RatePeriod;
  ratePeriodId: string;
  notes?: string;
  /** Optional initial disbursement/opening transaction posted atomically with loan creation. */
  initialDisbursement?: {
    eventId: string;
    idempotencyKey: string;
    effectiveDate: LocalDate;
    paymentMethod?: PaymentMethod;
    accountId?: string;
    referenceNo?: string;
    amountPaise: Paise;
    isOpeningBalance?: boolean;
  };
}

export interface PostTransactionInput {
  id: string;
  idempotencyKey: string;
  type: EventType;
  effectiveDate: LocalDate;
  paymentMethod?: PaymentMethod;
  referenceNo?: string;
  note?: string;
  sourceDevice?: string;
  reversesEventId?: string;
  /** Optional explicit total; when provided, MUST equal sum of allocations (0 for REVERSAL). */
  totalAmountPaise?: Paise;
  allocations: Array<{
    id: string;
    loanId: string;
    accountId?: string;
    component: AllocationComponent;
    amountPaise: Paise;
  }>;
}

export interface AuditEventRecord {
  id: string;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  reason: string | null;
  createdAtUtc: string;
}
