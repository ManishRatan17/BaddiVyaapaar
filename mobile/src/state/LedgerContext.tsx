import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Platform } from 'react-native';
import {apiBase as API_BASE_URL,useSession} from '@/src/auth/SessionGate';

import {
  ApiError,
  createLedgerApiClient,
  type LedgerApiClient,
  type ServerAccountReconciliationResponse,
} from '@/src/api/ledgerApiClient';
import {
  getCacheMetadata,
  ensureCacheOwner,
  isCacheStale,
  replaceReadCacheAtomically,
} from '@/src/db/cache';
import { openExpoSqliteExecutor } from '@/src/db/expoSqliteAdapter';
import { runMigrations } from '@/src/db/migrate';
import { createRepositories } from '@/src/db/repositories';
import type {
  AccountRecord,
  AccountType,
  LoanRecord,
  PersonRecord,
  SqlExecutor,
} from '@/src/db/types';
import {
  paymentModeToAccountType,
  resolveAccountForPaymentMode,
} from '@/src/domain/accounts';
import { assertNotFutureDate } from '@/src/domain/dates';
import {
  computeLoanPosition,
  validateRepaymentAgainstPosition,
} from '@/src/domain/interestEngine';
import {
  assertOnOrAfterDate,
  validateIndianPhone,
  validateInterestRate,
} from '@/src/domain/validations';
import type {
  DayCountConvention,
  Direction,
  InterestMethod,
  LedgerEvent,
  LoanPosition,
  LocalDate,
  Paise,
  PaymentMethod,
  RatePeriod,
  RatePeriodChange,
  RatePpm,
} from '@/src/domain/types';
import { getTodayLocalDate, makeId } from '@/src/utils/id';

export type ConnectionStatus = 'checking' | 'online' | 'offline';

export interface LoanSummary {
  loan: LoanRecord;
  person: PersonRecord;
  position: LoanPosition;
  events: LedgerEvent[];
  ratePeriods: RatePeriodChange[];
}

export interface DashboardKPIs {
  asOfDate: LocalDate;
  totalReceivablePrincipalPaise: Paise;
  totalReceivableInterestUnpaidPaise: Paise;
  totalReceivablePaise: Paise;
  interestCollectedPaise: Paise;
  totalPayablePrincipalPaise: Paise;
  totalPayableInterestUnpaidPaise: Paise;
  totalPayablePaise: Paise;
  interestPaidPaise: Paise;
  netInterestCashFlowPaise: Paise;
  lentCount: number;
  borrowedCount: number;
}

export interface AddLoanFormInput {
  personId: string;
  direction: Direction;
  principalPaise: Paise;
  interestMethod: InterestMethod;
  dayCountConvention: DayCountConvention;
  ratePpm: RatePpm;
  ratePeriod: RatePeriod;
  startDate: LocalDate;
  maturityDate?: LocalDate;
  paymentMethod?: PaymentMethod;
  accountId?: string;
  referenceNo?: string;
  notes?: string;
}

export interface RecordPaymentFormInput {
  loanId: string;
  effectiveDate: LocalDate;
  paymentMethod: PaymentMethod;
  accountId?: string;
  referenceNo?: string;
  note?: string;
  interestPaise: Paise;
  principalPaise: Paise;
  feePaise: Paise;
  unallocatedCreditPaise: Paise;
}

export interface AuthoritativeReportTotals {
  asOf: LocalDate;
  LENT: {
    principalPaise: Paise;
    interestPaise: Paise;
    totalDuePaise: Paise;
  };
  BORROWED: {
    principalPaise: Paise;
    interestPaise: Paise;
    totalDuePaise: Paise;
  };
}

interface LedgerContextValue {
  ready: boolean;
  error: string | null;
  isWebFallback: boolean;
  connectionStatus: ConnectionStatus;
  isOnline: boolean;
  isApiConfigured: boolean;
  isSyncing: boolean;
  isStale: boolean;
  lastSyncedAtUtc: string | null;
  syncError: string | null;
  legacyPendingCount: number;
  serverReportTotals: AuthoritativeReportTotals | null;
  accountReconciliation: ServerAccountReconciliationResponse | null;
  people: PersonRecord[];
  accounts: AccountRecord[];
  lentSummaries: LoanSummary[];
  borrowedSummaries: LoanSummary[];
  kpis: DashboardKPIs;
  getLoanSummary: (loanId: string) => LoanSummary | undefined;
  addPerson: (input: { name: string; phone?: string; notes?: string }) => Promise<PersonRecord>;
  addAccount: (input: {
    name: string;
    type: AccountType;
    openingBalancePaise?: Paise;
  }) => Promise<AccountRecord>;
  softDeletePerson: (personId: string) => Promise<void>;
  addLoan: (input: AddLoanFormInput) => Promise<LoanRecord>;
  recordPayment: (input: RecordPaymentFormInput) => Promise<void>;
  addPrincipalTopUp: (params: {
    loanId: string;
    amountPaise: Paise;
    effectiveDate: LocalDate;
    paymentMethod: PaymentMethod;
    accountId?: string;
    referenceNo?: string;
    note?: string;
  }) => Promise<void>;
  changeInterestRate: (params: {
    loanId: string;
    effectiveFrom: LocalDate;
    ratePpm: RatePpm;
    ratePeriod: RatePeriod;
    reason?: string;
  }) => Promise<void>;
  refresh: () => Promise<void>;
  refreshFromServer: () => Promise<boolean>;
}

const EMPTY_KPIS: DashboardKPIs = {
  asOfDate: getTodayLocalDate(),
  totalReceivablePrincipalPaise: 0n,
  totalReceivableInterestUnpaidPaise: 0n,
  totalReceivablePaise: 0n,
  interestCollectedPaise: 0n,
  totalPayablePrincipalPaise: 0n,
  totalPayableInterestUnpaidPaise: 0n,
  totalPayablePaise: 0n,
  interestPaidPaise: 0n,
  netInterestCashFlowPaise: 0n,
  lentCount: 0,
  borrowedCount: 0,
};

const RECONNECT_POLL_MS = 15_000;


const LedgerContext = createContext<LedgerContextValue | null>(null);

export function LedgerProvider({ children }: { children: React.ReactNode }) {
  const {user,getToken}=useSession();
  const currentSnapshot=useRef<string|undefined>(undefined);
  const executorRef = useRef<SqlExecutor | null>(null);
  const refreshInFlightRef = useRef<Promise<boolean> | null>(null);

  const apiClient = useMemo<LedgerApiClient | null>(() => {
    if (!API_BASE_URL) return null;
    return createLedgerApiClient({
      baseUrl: API_BASE_URL,
      getAuthToken:getToken,
      refreshAuthToken:getToken,
    });
  }, [getToken]);

  const isApiConfigured = apiClient !== null;
  const isWebFallback = Platform.OS === 'web';

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    isApiConfigured ? 'checking' : 'offline'
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAtUtc, setLastSyncedAtUtc] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [legacyPendingCount, setLegacyPendingCount] = useState(0);

  const [people, setPeople] = useState<PersonRecord[]>([]);
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [summaries, setSummaries] = useState<LoanSummary[]>([]);
  const [serverReportTotals, setServerReportTotals] =
    useState<AuthoritativeReportTotals | null>(null);
  const [accountReconciliation, setAccountReconciliation] =
    useState<ServerAccountReconciliationResponse | null>(null);

  const isOnline = connectionStatus === 'online' && isApiConfigured;
  const isStale = useMemo(
    () => !isOnline || isCacheStale(lastSyncedAtUtc),
    [isOnline, lastSyncedAtUtc]
  );

  /**
   * Read-only hydration from local SQLite cache.
   * Never mutates financial records or writes to `sync_outbox`.
   */
  const loadFromCache = useCallback(async (executor: SqlExecutor) => {
    const repos = createRepositories(executor);
    const asOfDate = getTodayLocalDate();

    const [
      allPeopleIncludingDeleted,
      activeAccounts,
      lentLoans,
      borrowedLoans,
      cacheMeta,
    ] = await Promise.all([
      repos.people.list(undefined, true),
      repos.accounts.list(),
      repos.loans.listByDirection('LENT'),
      repos.loans.listByDirection('BORROWED'),
      getCacheMetadata(executor),
    ]);

    const peopleMap = new Map<string, PersonRecord>();
    for (const p of allPeopleIncludingDeleted) peopleMap.set(p.id, p);

    const activePeople = allPeopleIncludingDeleted.filter(
      (p) => !p.archived && !p.deletedAtUtc
    );

    const allLoans = [...lentLoans, ...borrowedLoans];
    const nextSummaries: LoanSummary[] = [];

    for (const loan of allLoans) {
      const person = peopleMap.get(loan.personId);
      if (!person) continue;
      const [terms, events] = await Promise.all([
        repos.loans.getTerms(loan.id),
        repos.ledger.listEventsForLoan(loan.id),
      ]);
      if (!terms) continue;
      const position = computeLoanPosition(terms, events, asOfDate);
      nextSummaries.push({
        loan,
        person,
        position,
        events,
        ratePeriods: terms.ratePeriods,
      });
    }

    setPeople(activePeople);
    setAccounts(activeAccounts);
    setSummaries(nextSummaries);
    setLastSyncedAtUtc(cacheMeta.lastSyncedAtUtc);
    setLegacyPendingCount(cacheMeta.legacyPendingCount);
  }, []);

  /**
   * Fetch authoritative snapshot from the server and atomically refresh the SQLite read cache.
   * Coalesces overlapping triggers (launch, foreground, reconnect, post-write).
   */
  const refreshFromServer = useCallback(async (afterWrite=false): Promise<boolean> => {
    if (!apiClient || !executorRef.current) {
      setConnectionStatus('offline');
      setSyncError(
        apiClient
          ? null
          : 'Cloud API URL is not configured. Running in read-only cached mode.'
      );
      return false;
    }

    if(afterWrite && refreshInFlightRef.current)await refreshInFlightRef.current;
    if (refreshInFlightRef.current) {
      return refreshInFlightRef.current;
    }

    const work = (async () => {
      setIsSyncing(true);
      try {
        const snapshot = await apiClient.fetchSnapshot();
        const recon=await apiClient.fetchAccountReconciliation(snapshot.snapshot);
        await replaceReadCacheAtomically(executorRef.current!, snapshot);
        await loadFromCache(executorRef.current!);
        if (snapshot.reports) {
          setServerReportTotals({
            asOf: snapshot.reports.asOf,
            LENT: {
              principalPaise: BigInt(snapshot.reports.totals.LENT.principalPaise),
              interestPaise: BigInt(snapshot.reports.totals.LENT.interestPaise),
              totalDuePaise: BigInt(snapshot.reports.totals.LENT.totalDuePaise),
            },
            BORROWED: {
              principalPaise: BigInt(snapshot.reports.totals.BORROWED.principalPaise),
              interestPaise: BigInt(snapshot.reports.totals.BORROWED.interestPaise),
              totalDuePaise: BigInt(snapshot.reports.totals.BORROWED.totalDuePaise),
            },
          });
        }
        setAccountReconciliation(recon);
        currentSnapshot.current=snapshot.snapshot;
        setConnectionStatus('online');
        setSyncError(null);
        return true;
      } catch (err) {
        const isOfflineError =
          err instanceof ApiError && (err.isNetworkError || err.isTimeout);
        if (isOfflineError) {
          setConnectionStatus('offline');
          setSyncError(err.message);
        } else {
          // Server reachable but returned auth/HTTP error — keep cache intact and surface truthfully.
          setConnectionStatus('offline');
          setSyncError(
            err instanceof Error
              ? err.message
              : 'Could not refresh records from server.'
          );
        }
        return false;
      } finally {
        setIsSyncing(false);
        refreshInFlightRef.current = null;
      }
    })();

    refreshInFlightRef.current = work;
    return work;
  }, [apiClient, loadFromCache]);

  const refresh = useCallback(async () => {
    if (isApiConfigured) {
      await refreshFromServer();
      return;
    }
    if (executorRef.current) {
      await loadFromCache(executorRef.current);
    }
  }, [isApiConfigured, refreshFromServer, loadFromCache]);

  // 1. Initial launch: hydrate cache immediately, then refresh from server
  useEffect(() => {
    let active = true;

    async function init() {
      if (isWebFallback) {
        if (active) {
          setError(
            'SQLite read cache runs on Android/iOS (Expo Go or Dev Build). Web preview shows empty state.'
          );
          setReady(true);
        }
        return;
      }

      try {
        const executor = await openExpoSqliteExecutor('ledger-'+user.id+'.db');
        await runMigrations(executor);
        await ensureCacheOwner(executor,user.id);
        if (!active) return;
        executorRef.current = executor;
        await loadFromCache(executor);
        if (active) setReady(true);
        // Trigger authoritative cloud refresh without blocking initial cached view
        if (apiClient) {
          void refreshFromServer();
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Failed to initialize local cache.'
          );
          setReady(true);
        }
      }
    }

    init();
    return () => {
      active = false;
      executorRef.current=null;
    };
  }, [isWebFallback, loadFromCache, apiClient, refreshFromServer,user.id]);

  // 2. Foreground refresh: pull latest server snapshot whenever app returns to active state
  useEffect(() => {
    if (!apiClient || isWebFallback) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && executorRef.current) {
        void refreshFromServer();
      }
    });
    return () => sub.remove();
  }, [apiClient, isWebFallback, refreshFromServer]);

  // 3. Reconnect polling: while offline, probe /health and auto-refresh once back online
  useEffect(() => {
    if (!apiClient || isWebFallback) return;
    const timer = setInterval(async () => {
      if (!executorRef.current || AppState.currentState!=='active' || refreshInFlightRef.current) return;
      try{
        const head=await apiClient.freshness();
        if(connectionStatus!=='online'||currentSnapshot.current!==head.snapshot)await refreshFromServer();
      }catch{setConnectionStatus('offline');}
    }, RECONNECT_POLL_MS);
    return () => clearInterval(timer);
  }, [apiClient, isWebFallback, connectionStatus, refreshFromServer]);

  const assertOnlineWrite = useCallback((): LedgerApiClient => {
    if (!apiClient) {
      throw new Error(
        'Cloud API URL is not configured. Financial writes require an online server.'
      );
    }
    if (connectionStatus !== 'online') {
      throw new Error(
        'You are offline. Connect to the internet to add or update financial records.'
      );
    }
    return apiClient;
  }, [apiClient, connectionStatus]);

  const handleWriteError = useCallback((err: unknown): never => {
    if (err instanceof ApiError && (err.isNetworkError || err.isTimeout)) {
      setConnectionStatus('offline');
      setSyncError(err.message);
    }
    throw err instanceof Error ? err : new Error('Write request failed.');
  }, []);

  const addPerson = useCallback(
    async (input: { name: string; phone?: string; notes?: string }) => {
      const client = assertOnlineWrite();
      const trimmedName = input.name.trim();
      if (trimmedName.length < 2) {
        throw new Error('Name must be at least 2 characters.');
      }
      const phoneCheck = validateIndianPhone(input.phone);
      if (!phoneCheck.ok) {
        throw new Error(phoneCheck.error);
      }

      try {
        const created = await client.createPerson(
          {
            name: trimmedName,
            phone: phoneCheck.normalized,
            notes: input.notes?.trim() || undefined,
          },
          makeId('idem-person')
        );
        await refreshFromServer(true);
        const now = new Date().toISOString();
        return {
          id: created.id,
          name: trimmedName,
          phone: phoneCheck.normalized ?? null,
          address: null,
          notes: input.notes?.trim() || null,
          archived: false,
          deletedAtUtc: null,
          version: Number(created.version ?? 1),
          createdAtUtc: now,
          updatedAtUtc: now,
        };
      } catch (err) {
        return handleWriteError(err);
      }
    },
    [assertOnlineWrite, refreshFromServer, handleWriteError]
  );

  const addAccount = useCallback(
    async (input: { name: string; type: AccountType; openingBalancePaise?: Paise }) => {
      const client = assertOnlineWrite();
      const trimmedName = input.name.trim();
      if (trimmedName.length < 2) {
        throw new Error('Account name must be at least 2 characters.');
      }
      if (input.type === 'WALLET') {
        throw new Error('Only Cash, Bank, and UPI accounts are supported.');
      }

      try {
        const created = await client.createAccount(
          {
            name: trimmedName,
            accountType: input.type,
            openingBalancePaise: (input.openingBalancePaise ?? 0n).toString(),
          },
          makeId('idem-acc')
        );
        await refreshFromServer(true);
        const now = new Date().toISOString();
        return {
          id: created.id,
          name: trimmedName,
          type: input.type,
          openingBalancePaise: input.openingBalancePaise ?? 0n,
          archived: false,
          deletedAtUtc: null,
          version: Number(created.version ?? 1),
          createdAtUtc: now,
          updatedAtUtc: now,
        };
      } catch (err) {
        return handleWriteError(err);
      }
    },
    [assertOnlineWrite, refreshFromServer, handleWriteError]
  );

  const softDeletePerson = useCallback(async (_personId: string) => {
    assertOnlineWrite();
    throw new Error(
      'Deleting contacts is not yet supported by the cloud API. No local changes were made.'
    );
  }, [assertOnlineWrite]);

  const addLoan = useCallback(
    async (input: AddLoanFormInput) => {
      const client = assertOnlineWrite();
      assertNotFutureDate(input.startDate, getTodayLocalDate(), 'Disbursement date');
      const rateCheck = validateInterestRate(input.ratePpm, input.ratePeriod);
      if (!rateCheck.ok) {
        throw new Error(rateCheck.error);
      }
      const targetMode = input.paymentMethod ?? 'UPI';
      const resolvedAccount = resolveAccountForPaymentMode(
        accounts,
        targetMode,
        input.accountId
      );
      if (!resolvedAccount) {
        const neededType = paymentModeToAccountType(targetMode);
        throw new Error(
          `No ${neededType} account found. Add a ${neededType} account in Accounts & Balances.`
        );
      }

      // Server expects monthlyRatePpm (convert annual to monthly equivalent if needed).
      const monthlyRatePpm =
        input.ratePeriod === 'MONTHLY'
          ? input.ratePpm
          : (input.ratePpm + 6n) / 12n;

      try {
        const created = await client.createLoan(
          {
            personId: input.personId,
            direction: input.direction,
            accountId: resolvedAccount.id,
            effectiveDate: input.startDate,
            amountPaise: input.principalPaise.toString(),
            monthlyRatePpm: monthlyRatePpm.toString(),
            maturityDate: input.maturityDate ?? null,
            referenceNo: input.referenceNo?.trim() || undefined,
            note: input.notes?.trim() || undefined,
          },
          makeId('idem-loan')
        );
        await refreshFromServer(true);
        const now = new Date().toISOString();
        const loanRecord: LoanRecord = {
          id: created.id,
          personId: input.personId,
          direction: input.direction,
          status: 'ACTIVE',
          currency: 'INR',
          agreedPrincipalPaise: input.principalPaise,
          interestMethod: 'REDUCING_SIMPLE',
          dayCountConvention: 'ACTUAL_ACTUAL',
          calendarMonthProration: true,
          includeStartDate: true,
          startDate: input.startDate,
          maturityDate: input.maturityDate ?? null,
          notes: input.notes?.trim() || null,
          deletedAtUtc: null,
          version: Number(created.version ?? 1),
          createdAtUtc: now,
          updatedAtUtc: now,
        };
        return loanRecord;
      } catch (err) {
        return handleWriteError(err);
      }
    },
    [assertOnlineWrite, accounts, refreshFromServer, handleWriteError]
  );

  const recordPayment = useCallback(
    async (input: RecordPaymentFormInput) => {
      const client = assertOnlineWrite();
      assertNotFutureDate(input.effectiveDate, getTodayLocalDate(), 'Payment date');

      const summary = summaries.find((s) => s.loan.id === input.loanId);
      if (!summary) {
        throw new Error('Loan not found. Please refresh and try again.');
      }
      assertOnOrAfterDate(
        input.effectiveDate,
        summary.loan.startDate,
        'Payment date',
        'loan start date'
      );
      const resolvedAccount = resolveAccountForPaymentMode(
        accounts,
        input.paymentMethod,
        input.accountId
      );
      if (!resolvedAccount) {
        const neededType = paymentModeToAccountType(input.paymentMethod);
        throw new Error(
          `No ${neededType} account found. Add a ${neededType} account in Accounts & Balances.`
        );
      }

      const validation = validateRepaymentAgainstPosition(summary.position, {
        principalPaise: input.principalPaise,
        interestPaise: input.interestPaise,
        feePaise: input.feePaise,
        unallocatedCreditPaise: input.unallocatedCreditPaise,
      });
      if (!validation.ok) {
        throw new Error(validation.error);
      }

      const totalPaise =
        input.principalPaise +
        input.interestPaise +
        input.feePaise +
        input.unallocatedCreditPaise;
      if (totalPaise <= 0n) {
        throw new Error('Enter a payment amount greater than ₹0.');
      }

      const paymentId = makeId('tx');
      try {
        await client.recordRepayment(
          input.loanId,
          {
            paymentId,
            expectedVersion: summary.loan.version,
            accountId: resolvedAccount.id,
            effectiveDate: input.effectiveDate,
            amountPaise: totalPaise.toString(),
            referenceNo: input.referenceNo?.trim() || undefined,
            note: input.note?.trim() || undefined,
          },
          `idem-${paymentId}`
        );
        await refreshFromServer(true);
      } catch (err) {
        return handleWriteError(err);
      }
    },
    [assertOnlineWrite, accounts, summaries, refreshFromServer, handleWriteError]
  );

  const addPrincipalTopUp = useCallback(
    async (_params: {
      loanId: string;
      amountPaise: Paise;
      effectiveDate: LocalDate;
      paymentMethod: PaymentMethod;
      accountId?: string;
      referenceNo?: string;
      note?: string;
    }) => {
      assertOnlineWrite();
      throw new Error(
        'Principal top-up is not yet supported by the cloud API. Create a new loan or wait for server support.'
      );
    },
    [assertOnlineWrite]
  );

  const changeInterestRate = useCallback(
    async (_params: {
      loanId: string;
      effectiveFrom: LocalDate;
      ratePpm: RatePpm;
      ratePeriod: RatePeriod;
      reason?: string;
    }) => {
      assertOnlineWrite();
      throw new Error(
        'Interest rate revision is not yet supported by the cloud API. No local changes were made.'
      );
    },
    [assertOnlineWrite]
  );

  const lentSummaries = useMemo(
    () => summaries.filter((s) => s.loan.direction === 'LENT'),
    [summaries]
  );

  const borrowedSummaries = useMemo(
    () => summaries.filter((s) => s.loan.direction === 'BORROWED'),
    [summaries]
  );

  const kpis = useMemo<DashboardKPIs>(() => {
    if (summaries.length === 0 && !serverReportTotals) return EMPTY_KPIS;
    let totalReceivablePrincipalPaise = 0n;
    let totalReceivableInterestUnpaidPaise = 0n;
    let interestCollectedPaise = 0n;
    let totalPayablePrincipalPaise = 0n;
    let totalPayableInterestUnpaidPaise = 0n;
    let interestPaidPaise = 0n;

    for (const s of summaries) {
      if (s.loan.direction === 'LENT') {
        totalReceivablePrincipalPaise += s.position.principalOutstandingPaise;
        totalReceivableInterestUnpaidPaise += s.position.interestUnpaidPaise;
        interestCollectedPaise += s.position.interestPaidPaise;
      } else {
        totalPayablePrincipalPaise += s.position.principalOutstandingPaise;
        totalPayableInterestUnpaidPaise += s.position.interestUnpaidPaise;
        interestPaidPaise += s.position.interestPaidPaise;
      }
    }

    // Prefer authoritative backend /api/v1/reports totals when synced online.
    const authLent = isOnline && serverReportTotals ? serverReportTotals.LENT : null;
    const authBorrowed = isOnline && serverReportTotals ? serverReportTotals.BORROWED : null;

    const finalRecPrincipal = authLent ? authLent.principalPaise : totalReceivablePrincipalPaise;
    const finalRecInterest = authLent ? authLent.interestPaise : totalReceivableInterestUnpaidPaise;
    const finalRecTotal = authLent ? authLent.totalDuePaise : finalRecPrincipal + finalRecInterest;

    const finalPayPrincipal = authBorrowed ? authBorrowed.principalPaise : totalPayablePrincipalPaise;
    const finalPayInterest = authBorrowed ? authBorrowed.interestPaise : totalPayableInterestUnpaidPaise;
    const finalPayTotal = authBorrowed ? authBorrowed.totalDuePaise : finalPayPrincipal + finalPayInterest;

    return {
      asOfDate: serverReportTotals?.asOf ?? getTodayLocalDate(),
      totalReceivablePrincipalPaise: finalRecPrincipal,
      totalReceivableInterestUnpaidPaise: finalRecInterest,
      totalReceivablePaise: finalRecTotal,
      interestCollectedPaise,
      totalPayablePrincipalPaise: finalPayPrincipal,
      totalPayableInterestUnpaidPaise: finalPayInterest,
      totalPayablePaise: finalPayTotal,
      interestPaidPaise,
      netInterestCashFlowPaise: interestCollectedPaise - interestPaidPaise,
      lentCount: lentSummaries.length,
      borrowedCount: borrowedSummaries.length,
    };
  }, [summaries, lentSummaries.length, borrowedSummaries.length, isOnline, serverReportTotals]);

  const getLoanSummary = useCallback(
    (loanId: string) => summaries.find((s) => s.loan.id === loanId),
    [summaries]
  );

  const value = useMemo<LedgerContextValue>(
    () => ({
      ready,
      error,
      isWebFallback,
      connectionStatus,
      isOnline,
      isApiConfigured,
      isSyncing,
      isStale,
      lastSyncedAtUtc,
      syncError,
      legacyPendingCount,
      serverReportTotals,
      accountReconciliation,
      people,
      accounts,
      lentSummaries,
      borrowedSummaries,
      kpis,
      getLoanSummary,
      addPerson,
      addAccount,
      softDeletePerson,
      addLoan,
      recordPayment,
      addPrincipalTopUp,
      changeInterestRate,
      refresh,
      refreshFromServer,
    }),
    [
      ready,
      error,
      isWebFallback,
      connectionStatus,
      isOnline,
      isApiConfigured,
      isSyncing,
      isStale,
      lastSyncedAtUtc,
      syncError,
      legacyPendingCount,
      serverReportTotals,
      accountReconciliation,
      people,
      accounts,
      lentSummaries,
      borrowedSummaries,
      kpis,
      getLoanSummary,
      addPerson,
      addAccount,
      softDeletePerson,
      addLoan,
      recordPayment,
      addPrincipalTopUp,
      changeInterestRate,
      refresh,
      refreshFromServer,
    ]
  );

  return (
    <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>
  );
}

export function useLedger(): LedgerContextValue {
  const ctx = useContext(LedgerContext);
  if (!ctx) throw new Error('useLedger must be used inside <LedgerProvider>.');
  return ctx;
}
