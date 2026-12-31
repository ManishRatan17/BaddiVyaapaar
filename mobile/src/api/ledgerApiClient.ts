import type { AccountType } from '../db/types.ts';
import type {
  DayCountConvention,
  Direction,
  EventType,
  InterestMethod,
  LoanStatus,
  LocalDate,
  PaymentMethod,
  RatePeriod,
} from '../domain/types.ts';

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly requestId?: string;
  readonly isNetworkError: boolean;
  readonly isTimeout: boolean;

  constructor(params: {
    code: string;
    message: string;
    status: number;
    requestId?: string;
    isNetworkError?: boolean;
    isTimeout?: boolean;
  }) {
    super(params.message);
    this.name = 'ApiError';
    this.code = params.code;
    this.status = params.status;
    this.requestId = params.requestId;
    this.isNetworkError = Boolean(params.isNetworkError);
    this.isTimeout = Boolean(params.isTimeout);
  }
}

export interface ApiPage<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface ServerPerson {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  version: string | number;
  archived: boolean;
}

export interface ServerAccount {
  id: string;
  name: string;
  accountType: AccountType;
  openingBalancePaise: string;
  currentBalancePaise: string;
  version: string | number;
  archived: boolean;
}

export interface ServerRatePeriod {
  date: LocalDate;
  ppm: string;
  period: RatePeriod;
}

export interface ServerLoan {
  calendarMonthProration?: boolean;
  id: string;
  personId: string;
  direction: Direction;
  status: LoanStatus;
  agreedPrincipalPaise: string;
  interestMethod: InterestMethod;
  dayCountConvention: DayCountConvention;
  includeStartDate: boolean;
  notes: string | null;
  version: string | number;
  startDate: LocalDate;
  maturityDate: LocalDate | null;
  rates: ServerRatePeriod[];
  asOf?: LocalDate;
  principalPaise?: string;
  interestPaise?: string;
  totalDuePaise?: string;
}

export interface ServerAllocation {
  loanId: string;
  accountId: string | null;
  component: 'PRINCIPAL' | 'INTEREST' | 'FEE' | 'UNALLOCATED_CREDIT';
  amountPaise: string;
}

export interface ServerTransaction {
  id: string;
  eventType: EventType;
  effectiveDate: LocalDate;
  recordedAtUtc: string;
  totalAmountPaise: string;
  paymentMethod: PaymentMethod | null;
  referenceNo: string | null;
  note: string | null;
  reversesEventId: string | null;
  reversed: boolean;
  allocations: ServerAllocation[];
}

export interface ServerAccountReconciliationRow {
  accountId: string;
  name: string;
  accountType: AccountType;
  openingPaise: string;
  receivedPaise: string;
  paidPaise: string;
  interestReceivedPaise: string;
  interestPaidPaise: string;
  currentBalancePaise: string;
  differencePaise: string;
  entries: string;
}

export interface ServerAccountReconciliationResponse {
  combinedPaise: string;
  balances: Array<
    Pick<
      ServerAccountReconciliationRow,
      'accountType' | 'currentBalancePaise' | 'receivedPaise' | 'paidPaise' | 'openingPaise'
    >
  >;
  accounts: ServerAccountReconciliationRow[];
  totals: {
    openingPaise: string;
    receivedPaise: string;
    paidPaise: string;
    currentBalancePaise: string;
    interestReceivedPaise: string;
    interestPaidPaise: string;
  };
  unassigned: unknown | null;
  invalidTransactions: string;
  reconciled: boolean;
}

export interface ServerReportBucket {
  principalPaise: string;
  interestPaise: string;
  totalDuePaise: string;
}

export interface ServerReportResponse {
  items: ServerLoan[];
  total: number;
  totals: {
    LENT: ServerReportBucket;
    BORROWED: ServerReportBucket;
  };
  asOf: LocalDate;
  limit: number;
  offset: number;
}

export interface CloudSnapshot {
  snapshot?: string;
  people: ServerPerson[];
  accounts: ServerAccount[];
  loans: ServerLoan[];
  transactions: ServerTransaction[];
  reports?: ServerReportResponse;
  syncedAtUtc: string;
}

export interface CreatePersonPayload {
  name: string;
  phone?: string;
  address?: string;
  notes?: string;
}

export interface CreateLoanPayload {
  personId: string;
  direction: Direction;
  paymentMethod: PaymentMethod;
  effectiveDate: LocalDate;
  amountPaise: string;
  monthlyRatePpm?: string;
  ratePpm?: string;
  ratePeriod?: RatePeriod;
  maturityDate?: LocalDate | null;
  referenceNo?: string;
  note?: string;
}

export interface CreateRatePeriodPayload {
  expectedVersion: number;
  effectiveFrom: LocalDate;
  ratePpm: string;
  ratePeriod: RatePeriod;
  reason?: string;
}

export interface CreateRepaymentPayload {
  paymentId: string;
  expectedVersion: number;
  paymentMethod: PaymentMethod;
  effectiveDate: LocalDate;
  amountPaise: string;
  referenceNo?: string;
  note?: string;
}

export interface LedgerApiClientConfig {
  baseUrl: string;
  getAuthToken?: () => Promise<string | null> | string | null;
  refreshAuthToken?: (rejected: string) => Promise<string>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const HEALTH_TIMEOUT_MS = 5_000;
const PAGE_LIMIT = 100;

function errorMessageForCode(code: string, status: number): string {
  switch (code) {
    case 'UNAUTHORIZED':
      return 'Authentication required. Sign in or check API configuration.';
    case 'DATABASE_UNAVAILABLE':
      return 'Server database is temporarily unavailable. Please try again.';
    case 'FUTURE_DATE':
      return 'Future dates are not allowed for financial transactions.';
    case 'INVALID_MATURITY':
      return 'Maturity date must be on or after the disbursement date.';
    case 'PAYMENT_METHOD_REQUIRED':
      return 'Choose Cash, Bank, UPI or Cheque.';
    case 'PAYMENT_ACCOUNT_MISMATCH':
    case 'INVALID_ACCOUNT':
      return 'The payment method could not be linked. Refresh and try again.';
    case 'INVALID_PERSON':
      return 'Selected person was not found on the server.';
    case 'VERSION_CONFLICT':
      return 'This loan was updated on another device. Refresh and try again.';
    case 'LOAN_CLOSED':
      return 'This loan is already settled or closed.';
    case 'DUPLICATE_RATE_PERIOD':
      return 'A rate already exists for this date.';
    case 'BACKDATED_RATE_CHANGE':
      return 'This rate change would affect later payments. Choose a later date.';
    case 'INVALID_RATE_DATE':
      return 'Choose a date on or after the start of this loan.';
    case 'BACKDATED_PAYMENT':
      return 'Payment date cannot be earlier than the latest loan transaction.';
    case 'OVERPAYMENT':
      return 'Payment exceeds the total amount currently due.';
    case 'DUPLICATE_REFERENCE':
      return 'This UTR / reference number was already used for this balance.';
    case 'IDEMPOTENCY_CONFLICT':
      return 'Conflicting retry detected. Please refresh before submitting again.';
    case 'DUPLICATE_EVENT':
      return 'This transaction has already been recorded.';
    case 'NOT_FOUND':
      return 'The requested record was not found on the server.';
    case 'NETWORK_ERROR':
      return 'No internet connection or server unreachable.';
    case 'TIMEOUT':
      return 'Request timed out. Refresh to check if your write succeeded before retrying.';
    default:
      return status >= 500
        ? 'Server error. Please try again shortly.'
        : 'Request rejected by server. Please check your inputs.';
  }
}

export function createLedgerApiClient(config: LedgerApiClientConfig) {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const fetchFn = config.fetchImpl ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  async function request<T>(
    path: string,
    init: {
      method?: 'GET' | 'POST';
      body?: unknown;
      idempotencyKey?: string;
      timeoutOverrideMs?: number;
      skipAuth?: boolean;
      retried?: boolean;
    } = {},
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutOverrideMs ?? timeoutMs);

    try {
      const headers: Record<string, string> = {};
      if (init.body !== undefined) {
        headers['Content-Type'] = 'application/json';
      }
      if (init.idempotencyKey) {
        headers['Idempotency-Key'] = init.idempotencyKey;
      }
      if (!init.skipAuth && config.getAuthToken) {
        const token = await config.getAuthToken();
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }

      const response = await fetchFn(`${baseUrl}${path}`, {
        method: init.method ?? 'GET',
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: controller.signal,
      });

      if (
        response.status === 401 &&
        config.refreshAuthToken &&
        headers.Authorization &&
        !init.retried
      ) {
        clearTimeout(timer);
        await config.refreshAuthToken(headers.Authorization.slice(7));
        return request<T>(path, { ...init, retried: true });
      }
      if (!response.ok) {
        let code = `HTTP_${response.status}`;
        let requestId: string | undefined;
        try {
          const payload = (await response.json()) as {
            error?: { code?: string; requestId?: string };
          };
          if (payload?.error?.code) code = payload.error.code;
          if (payload?.error?.requestId) requestId = payload.error.requestId;
        } catch {
          // Keep HTTP status fallback code.
        }
        throw new ApiError({
          code,
          message: errorMessageForCode(code, response.status),
          status: response.status,
          requestId,
        });
      }

      return (await response.json()) as T;
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new ApiError({
          code: 'TIMEOUT',
          message: errorMessageForCode('TIMEOUT', 0),
          status: 0,
          isTimeout: true,
        });
      }
      throw new ApiError({
        code: 'NETWORK_ERROR',
        message: errorMessageForCode('NETWORK_ERROR', 0),
        status: 0,
        isNetworkError: true,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchAllPages<T>(resource: string, snapshot: string): Promise<T[]> {
    const collected: T[] = [];
    let offset = 0;

    while (true) {
      const page = await request<ApiPage<T>>(
        `/api/v1/${resource}?limit=${PAGE_LIMIT}&offset=${offset}&snapshot=${encodeURIComponent(snapshot)}`,
      );
      collected.push(...page.items);
      if (collected.length === page.total) {
        break;
      }
      if (!page.items.length || collected.length > page.total)
        throw new Error('Incomplete ledger snapshot');
      offset += page.items.length;
    }

    return collected;
  }

  const freshness = () => request<{ snapshot: string }>('/api/v1/freshness');
  return {
    baseUrl,
    freshness,

    async checkHealth(): Promise<boolean> {
      if (!baseUrl) return false;
      try {
        const res = await request<{ ok?: boolean }>('/health', {
          skipAuth: true,
          timeoutOverrideMs: HEALTH_TIMEOUT_MS,
        });
        return res?.ok === true;
      } catch {
        return false;
      }
    },

    async fetchAccountReconciliation(
      snapshot?: string,
    ): Promise<ServerAccountReconciliationResponse> {
      return request<ServerAccountReconciliationResponse>(
        '/api/v1/reports/accounts' + (snapshot ? '?snapshot=' + encodeURIComponent(snapshot) : ''),
      );
    },

    submission(idempotencyKey: string) {
      return request<{ result: { id: string } | null }>('/api/v1/submission', { idempotencyKey });
    },
    previewPayment(
      loanId: string,
      body: { expectedVersion: number; effectiveDate: string; amountPaise: string },
    ) {
      return request<{
        interestPaise: string;
        principalPaise: string;
        remainingPaise: string;
        version: string;
      }>('/api/v1/loans/' + encodeURIComponent(loanId) + '/repayments/preview', {
        method: 'POST',
        body,
      });
    },
    async portfolio(snapshot: string, since?: string) {
      const view = await request<{
        base?: string;
        snapshot: string;
        people: Record<string, unknown>;
        activity: Record<string, Record<string, unknown>>;
        accounts: ServerAccountReconciliationResponse;
        positions: Record<string, unknown>;
        kpis: { asOfDate: string };
        months: unknown;
        reports: unknown;
      }>(
        '/api/v1/portfolio?snapshot=' +
          encodeURIComponent(snapshot) +
          (since ? '&since=' + encodeURIComponent(since) : ''),
      );
      if (
        view.snapshot !== snapshot ||
        !view.accounts?.balances ||
        !view.accounts.combinedPaise ||
        !view.people ||
        !view.activity ||
        !view.positions ||
        !view.kpis?.asOfDate ||
        !view.months ||
        !view.reports ||
        !view.accounts
      )
        throw Error('Incomplete server portfolio');
      return view;
    },
    async fetchDelta(previous: string): Promise<CloudSnapshot | null> {
      const { snapshot } = await freshness();
      const cursor = previous.split('.')[1];
      if (!cursor || cursor === 'empty' || previous.split('.')[0] !== snapshot.split('.')[0])
        return null;
      const feed = await request<{
        hasMore: boolean;
        nextCursor: string;
        items: Array<{
          operation: string;
          resource: string;
          entityId: string;
          payload: Record<string, string>;
        }>;
      }>('/api/v1/changes?limit=100&cursor=' + encodeURIComponent(cursor));
      if (feed.hasMore || feed.nextCursor !== snapshot.split('.')[1] || feed.items.length > 40)
        return null;
      const keys = {
        people: new Set<string>(),
        accounts: new Set<string>(),
        loans: new Set<string>(),
        transactions: new Set<string>(),
      };
      for (const e of feed.items) {
        if (e.operation !== 'upsert' || !e.payload) return null;
        if (e.resource === 'loan_rate_periods') keys.loans.add(e.payload.loan_id);
        else if (e.resource === 'transaction_allocations') {
          keys.transactions.add(e.payload.transaction_id);
          keys.loans.add(e.payload.loan_id);
        } else if (
          e.resource === 'transactions' ||
          e.resource === 'accounts' ||
          e.resource === 'loans' ||
          e.resource === 'people'
        )
          keys[e.resource].add(e.entityId);
        else return null;
      }
      const details = <T>(resource: keyof typeof keys) =>
        Promise.all(
          [...keys[resource]].map((id) =>
            request<T>(
              '/api/v1/' +
                resource +
                '/' +
                encodeURIComponent(id) +
                '?snapshot=' +
                encodeURIComponent(snapshot),
            ),
          ),
        );
      const [people, accounts, loans, transactions] = await Promise.all([
        details<ServerPerson>('people'),
        details<ServerAccount>('accounts'),
        details<ServerLoan>('loans'),
        details<ServerTransaction>('transactions'),
      ]);
      return {
        people,
        accounts,
        loans,
        transactions,
        snapshot,
        syncedAtUtc: new Date().toISOString(),
      };
    },
    async fetchSnapshot(skipReports = false): Promise<CloudSnapshot> {
      for (let attempt = 0; ; attempt++) {
        const { snapshot } = await freshness();
        if (!snapshot) throw Error('Missing ledger snapshot');
        try {
          const [people, accounts, loans, transactions, reports] = await Promise.all([
            fetchAllPages<ServerPerson>('people', snapshot),
            fetchAllPages<ServerAccount>('accounts', snapshot),
            fetchAllPages<ServerLoan>('loans', snapshot),
            fetchAllPages<ServerTransaction>('transactions', snapshot),
            skipReports
              ? undefined
              : request<ServerReportResponse>(
                  '/api/v1/reports?limit=100&offset=0&snapshot=' + encodeURIComponent(snapshot),
                ),
          ]);
          return {
            people,
            accounts,
            loans,
            transactions,
            reports,
            syncedAtUtc: new Date().toISOString(),
            snapshot,
          };
        } catch (e) {
          if (!(e instanceof ApiError) || e.code !== 'SNAPSHOT_CHANGED' || attempt >= 2) throw e;
        }
      }
    },

    async createPerson(
      payload: CreatePersonPayload,
      idempotencyKey: string,
    ): Promise<{ id: string; version: string }> {
      return request('/api/v1/people', {
        method: 'POST',
        body: payload,
        idempotencyKey,
      });
    },

    async createLoan(
      payload: CreateLoanPayload,
      idempotencyKey: string,
    ): Promise<{ id: string; version: string; transactionId?: string }> {
      return request('/api/v1/loans', {
        method: 'POST',
        body: payload,
        idempotencyKey,
      });
    },

    async addRatePeriod(
      loanId: string,
      payload: CreateRatePeriodPayload,
      idempotencyKey: string,
    ): Promise<{
      id: string;
      loanId: string;
      version: string;
      effectiveFrom: LocalDate;
      ratePpm: string;
      ratePeriod: RatePeriod;
    }> {
      return request(`/api/v1/loans/${encodeURIComponent(loanId)}/rate-periods`, {
        method: 'POST',
        body: payload,
        idempotencyKey,
      });
    },

    async recordRepayment(
      loanId: string,
      payload: CreateRepaymentPayload,
      idempotencyKey: string,
    ): Promise<{
      id: string;
      loanId: string;
      version: string;
      status: LoanStatus;
      principalPaise: string;
      interestPaise: string;
      transactionId?: string;
    }> {
      return request(`/api/v1/loans/${encodeURIComponent(loanId)}/repayments`, {
        method: 'POST',
        body: payload,
        idempotencyKey,
      });
    },
  };
}

export type LedgerApiClient = ReturnType<typeof createLedgerApiClient>;
