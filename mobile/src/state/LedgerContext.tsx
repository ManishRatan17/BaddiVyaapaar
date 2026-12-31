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
import { apiBase as API_BASE_URL, useSession } from '@/src/auth/SessionGate';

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
import { readHistory, type HistoryEntry } from '@/src/db/history';
import { createRepositories, readLoanDetails } from '@/src/db/repositories';
import type { AccountRecord, LoanRecord, PersonRecord, SqlExecutor } from '@/src/db/types';

import {
  submitOnce,
  findConfirmedSubmissions,
  clearConfirmedSubmissions,
} from '@/src/db/submission';
import type { LedgerReportSummary } from '@/src/domain/reports';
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
import { getTodayLocalDate } from '@/src/utils/id';

export type ConnectionStatus = 'checking' | 'online' | 'offline' | 'sync-error';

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
  referenceNo?: string;
  notes?: string;
}

export interface RecordPaymentFormInput {
  loanId: string;
  effectiveDate: LocalDate;
  paymentMethod: PaymentMethod;
  referenceNo?: string;
  note?: string;
  amountPaise: Paise;
  expectedVersion: number;
}
type Portfolio = {
  snapshot: string;
  positions: Record<string, LoanPosition & { settled: boolean }>;
  people: Record<string, { lentPaise: bigint; borrowedPaise: bigint; loanCount: number }>;
  activity: Record<
    string,
    Record<
      string,
      Pick<
        LoanPosition,
        'principalOutstandingPaise' | 'interestUnpaidPaise' | 'totalOutstandingPaise'
      >
    >
  >;
  kpis: DashboardKPIs;
  months: Record<
    string,
    Record<
      | 'lentMainPaise'
      | 'lentUnpaidIntPaise'
      | 'lentIntReceivedPaise'
      | 'lentExpectedPaise'
      | 'borrowedMainPaise'
      | 'borrowedUnpaidIntPaise'
      | 'borrowedIntPaidPaise'
      | 'borrowedExpectedPaise'
      | 'netPaise',
      bigint
    >
  >;
  reports: Record<string, LedgerReportSummary>;
  invalidLoans?: Array<{ loanId: string; code: string }>;
};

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
  portfolio: Portfolio | null;
  previewPayment: LedgerApiClient['previewPayment'];
  accountReconciliation: ServerAccountReconciliationResponse | null;
  history: HistoryEntry[];
  people: PersonRecord[];
  accounts: AccountRecord[];
  lentSummaries: LoanSummary[];
  borrowedSummaries: LoanSummary[];
  kpis: DashboardKPIs;
  getLoanSummary: (loanId: string) => LoanSummary | undefined;
  addPerson: (input: { name: string; phone?: string; notes?: string }) => Promise<{ id: string }>;

  addLoan: (input: AddLoanFormInput) => Promise<{ id: string }>;
  recordPayment: (input: RecordPaymentFormInput) => ReturnType<LedgerApiClient['recordRepayment']>;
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
  const { user, getToken } = useSession();
  const currentSnapshot = useRef<string | undefined>(undefined);
  const executorRef = useRef<SqlExecutor | null>(null);
  const refreshInFlightRef = useRef<Promise<boolean> | null>(null);

  const apiClient = useMemo<LedgerApiClient | null>(() => {
    if (!API_BASE_URL) return null;
    return createLedgerApiClient({
      baseUrl: API_BASE_URL,
      getAuthToken: getToken,
      refreshAuthToken: getToken,
    });
  }, [getToken]);

  const isApiConfigured = apiClient !== null;
  const isWebFallback = Platform.OS === 'web';

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    isApiConfigured ? 'checking' : 'offline',
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAtUtc, setLastSyncedAtUtc] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [legacyPendingCount, setLegacyPendingCount] = useState(0);

  const [people, setPeople] = useState<PersonRecord[]>([]);
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [summaries, setSummaries] = useState<LoanSummary[]>([]);
  const [portfolio, setPortfolio] = useState<Portfolio | null>(null);
  const [accountReconciliation, setAccountReconciliation] =
    useState<ServerAccountReconciliationResponse | null>(null);

  const onlineRef = useRef(false);
  const isOnline = connectionStatus === 'online' && isApiConfigured && !!portfolio && !isSyncing;
  onlineRef.current = isOnline;
  const isStale = useMemo(
    () => !isOnline || isCacheStale(lastSyncedAtUtc),
    [isOnline, lastSyncedAtUtc],
  );

  /**
   * Read-only hydration from local SQLite cache.
   * Never mutates financial records or writes to `sync_outbox`.
   */
  const loadFromCache = useCallback(async (executor: SqlExecutor) => {
    const repos = createRepositories(executor);
    const saved = await executor.get<{ data: string }>(
      'SELECT data FROM portfolio_snapshot WHERE id=1',
    );
    const view: Portfolio | null = saved
      ? JSON.parse(saved.data, (key, value) =>
          key.endsWith('Paise') && typeof value === 'string' ? BigInt(value) : value,
        )
      : null;
    const { byLoan, byRate } = await readLoanDetails(executor);
    const [allPeopleIncludingDeleted, activeAccounts, lentLoans, borrowedLoans, cacheMeta] =
      await Promise.all([
        repos.people.list(undefined, true),
        repos.accounts.list(),
        repos.loans.listByDirection('LENT'),
        repos.loans.listByDirection('BORROWED'),
        getCacheMetadata(executor),
      ]);

    const peopleMap = new Map<string, PersonRecord>();
    for (const p of allPeopleIncludingDeleted) peopleMap.set(p.id, p);

    const activePeople = allPeopleIncludingDeleted.filter((p) => !p.archived && !p.deletedAtUtc);

    const allLoans = [...lentLoans, ...borrowedLoans];
    const nextSummaries: LoanSummary[] = [];
    const invalidLoanIds = new Set((view?.invalidLoans ?? []).map((x) => x.loanId));

    for (const loan of allLoans) {
      const person = peopleMap.get(loan.personId);
      if (!person) continue;
      if (!view) continue;
      // REM-02: Allow healthy loans to load while excluding loans flagged invalid by the server.
      if (invalidLoanIds.has(loan.id)) continue;
      const position = view.positions[loan.id];
      if (!position || position.asOfDate !== view.kpis.asOfDate)
        throw Error('Missing server position. Refresh required.');
      nextSummaries.push({
        loan: position.settled ? { ...loan, status: 'SETTLED' } : loan,
        person,
        position,
        events: byLoan.get(loan.id) ?? [],
        ratePeriods: byRate.get(loan.id) ?? [],
      });
    }
    setPortfolio(view);
    currentSnapshot.current = view?.snapshot;
    const cachedReport = await executor.get<{ report: string }>(
      'SELECT report FROM balance_snapshot WHERE id=1',
    );
    setAccountReconciliation(cachedReport ? JSON.parse(cachedReport.report) : null);
    setHistory(await readHistory(executor));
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
  const refreshFromServer = useCallback(
    async (afterWrite = false): Promise<boolean> => {
      if (!apiClient || !executorRef.current) {
        setConnectionStatus('offline');
        setSyncError(
          apiClient ? null : 'Cloud API URL is not configured. Running in read-only cached mode.',
        );
        return false;
      }

      if (afterWrite && refreshInFlightRef.current) await refreshInFlightRef.current;
      if (refreshInFlightRef.current) {
        return refreshInFlightRef.current;
      }

      const work = (async () => {
        if (!afterWrite) setConnectionStatus('checking');
        setIsSyncing(true);
        try {
          const db = executorRef.current!;
          const recovery = await findConfirmedSubmissions(db, apiClient);
          const recovered = recovery.kinds;
          const unresolved = await db.get<{ n: number }>(
            'SELECT COUNT(*) AS n FROM pending_submission',
          );
          const remainingCount = Math.max(0, (unresolved?.n ?? 0) - recovery.ids.length);
          const notice = recovered.length
            ? 'Earlier submission confirmed. Review the ledger before submitting again.'
            : remainingCount > 0
              ? 'An earlier submission is unconfirmed. Check the ledger before retrying the same details.'
              : null;
          if (
            !afterWrite &&
            !recovered.length &&
            currentSnapshot.current &&
            (await apiClient.freshness()).snapshot === currentSnapshot.current
          ) {
            const verified = new Date().toISOString();
            await db.run(
              "UPDATE sync_checkpoints SET last_pulled_at_utc=? WHERE device_id='cloud_snapshot'",
              [verified],
            );
            setLastSyncedAtUtc(verified);
            setConnectionStatus('online');
            setSyncError(notice);
            return true;
          }
          for (let attempt = 0; ; attempt++) {
            try {
              const delta =
                attempt === 0 && currentSnapshot.current
                  ? await apiClient.fetchDelta(currentSnapshot.current)
                  : null;
              const snapshot = delta ?? (await apiClient.fetchSnapshot(true));
              if (!snapshot.snapshot) throw Error('Missing server checkpoint');
              const view = await apiClient.portfolio(
                snapshot.snapshot,
                delta ? currentSnapshot.current : undefined,
              );
              if (executorRef.current !== db) return false;
              await replaceReadCacheAtomically(db, snapshot, view.accounts, view, !!delta);
              await loadFromCache(db);
              // REM-04: Only clear confirmed recovery rows AFTER cache replacement succeeds.
              if (recovery.ids.length > 0) {
                await clearConfirmedSubmissions(db, recovery.ids);
              }
              break;
            } catch (error) {
              if (
                attempt === 0 &&
                error instanceof ApiError &&
                ['INVALID_CURSOR', 'SNAPSHOT_CHANGED', 'NOT_FOUND'].includes(error.code)
              )
                continue;
              throw error;
            }
          }
          setConnectionStatus('online');
          setSyncError(notice);
          return true;
        } catch (err) {
          const isOfflineError = err instanceof ApiError && (err.isNetworkError || err.isTimeout);
          if (isOfflineError) {
            setConnectionStatus('offline');
            setSyncError(err.message);
          } else {
            // Server reachable but returned auth/HTTP error — keep cache intact and surface truthfully.
            setConnectionStatus('sync-error');
            setSyncError(
              err instanceof Error ? err.message : 'Could not refresh records from server.',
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
    },
    [apiClient, loadFromCache],
  );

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
            'SQLite read cache runs on Android/iOS (Expo Go or Dev Build). Web preview shows empty state.',
          );
          setReady(true);
        }
        return;
      }

      try {
        const executor = await openExpoSqliteExecutor('ledger-' + user.id + '.db');
        await runMigrations(executor);
        await ensureCacheOwner(executor, user.id);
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
          setError(err instanceof Error ? err.message : 'Failed to initialize local cache.');
          setReady(true);
        }
      }
    }

    init();
    return () => {
      active = false;
      executorRef.current = null;
    };
  }, [isWebFallback, loadFromCache, apiClient, refreshFromServer, user.id]);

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

  // 3. Reconnect polling with progressive backoff (PERF-10 / PERF-11):
  // 15s while healthy, backing off 30s -> 60s -> 120s max on consecutive offline failures.
  useEffect(() => {
    if (!apiClient || isWebFallback) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let failures = 0;

    const schedule = () => {
      if (cancelled) return;
      const delay = Math.min(RECONNECT_POLL_MS * 2 ** failures, 120_000);
      timer = setTimeout(async () => {
        if (cancelled) return;
        if (
          !executorRef.current ||
          AppState.currentState !== 'active' ||
          refreshInFlightRef.current
        ) {
          schedule();
          return;
        }
        try {
          const head = await apiClient.freshness();
          failures = 0;
          if (connectionStatus !== 'online' || currentSnapshot.current !== head.snapshot) {
            await refreshFromServer();
          }
        } catch {
          failures = Math.min(failures + 1, 3);
          setConnectionStatus('offline');
        }
        schedule();
      }, delay);
    };

    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [apiClient, isWebFallback, connectionStatus, refreshFromServer]);

  const assertOnlineWrite = useCallback((): LedgerApiClient => {
    if (!apiClient) {
      throw new Error(
        'Cloud API URL is not configured. Financial writes require an online server.',
      );
    }
    if (!onlineRef.current || !executorRef.current || refreshInFlightRef.current) {
      throw new Error(
        'You are offline. Connect to the internet to add or update financial records.',
      );
    }
    return apiClient;
  }, [apiClient, isOnline]);

  const handleWriteError = useCallback((err: unknown): never => {
    if (err instanceof ApiError && err.code === 'VERSION_CONFLICT') {
      setConnectionStatus('sync-error');
      setSyncError(err.message);
    }
    if (err instanceof ApiError && (err.isNetworkError || err.isTimeout || err.status >= 500)) {
      onlineRef.current = false;
      setConnectionStatus('offline');
      setSyncError('Confirmation unavailable. Refresh and check the ledger before retrying.');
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
        const body = {
          name: trimmedName,
          phone: phoneCheck.normalized,
          notes: input.notes?.trim() || undefined,
        };
        const created = await submitOnce(executorRef.current!, 'person', body, (key) =>
          client.createPerson(body, key),
        );
        await refreshFromServer(true);
        return created;
      } catch (err) {
        return handleWriteError(err);
      }
    },
    [assertOnlineWrite, refreshFromServer, handleWriteError],
  );

  const addLoan = useCallback(
    async (input: AddLoanFormInput) => {
      const client = assertOnlineWrite();

      const rateCheck = validateInterestRate(input.ratePpm, input.ratePeriod);
      if (!rateCheck.ok) {
        throw new Error(rateCheck.error);
      }
      const targetMode = input.paymentMethod ?? 'UPI';

      try {
        const body = {
          personId: input.personId,
          direction: input.direction,
          paymentMethod: targetMode,
          effectiveDate: input.startDate,
          amountPaise: input.principalPaise.toString(),
          ratePpm: input.ratePpm.toString(),
          ratePeriod: input.ratePeriod,
          maturityDate: input.maturityDate ?? null,
          referenceNo: input.referenceNo?.trim() || undefined,
          note: input.notes?.trim() || undefined,
        };
        const created = await submitOnce(executorRef.current!, 'loan', body, (key) =>
          client.createLoan(body, key),
        );
        await refreshFromServer(true);
        return created;
      } catch (err) {
        return handleWriteError(err);
      }
    },
    [assertOnlineWrite, refreshFromServer, handleWriteError],
  );

  const previewPayment = useCallback<LedgerApiClient['previewPayment']>(
    async (loanId, body) => {
      try {
        return await assertOnlineWrite().previewPayment(loanId, body);
      } catch (err) {
        return handleWriteError(err);
      }
    },
    [assertOnlineWrite, handleWriteError],
  );

  const recordPayment = useCallback(
    async (input: RecordPaymentFormInput) => {
      const client = assertOnlineWrite();
      const { loanId, ...values } = input;
      const body = { ...values, amountPaise: input.amountPaise.toString() };
      try {
        const receipt = await submitOnce(executorRef.current!, 'payment-' + loanId, body, (key) =>
          client.recordRepayment(loanId, { ...body, paymentId: key }, key),
        );
        await refreshFromServer(true);
        return receipt;
      } catch (err) {
        return handleWriteError(err);
      }
    },
    [assertOnlineWrite, refreshFromServer, handleWriteError],
  );

  const changeInterestRate = useCallback(
    async (params: {
      loanId: string;
      effectiveFrom: LocalDate;
      ratePpm: RatePpm;
      ratePeriod: RatePeriod;
      reason?: string;
    }) => {
      const client = assertOnlineWrite();
      const summary = summaries.find((s) => s.loan.id === params.loanId);
      if (!summary) {
        throw new Error('Loan not found. Please refresh and try again.');
      }
      try {
        const body = {
          expectedVersion: summary.loan.version,
          effectiveFrom: params.effectiveFrom,
          ratePpm: params.ratePpm.toString(),
          ratePeriod: params.ratePeriod,
          reason: params.reason?.trim() || undefined,
        };
        await submitOnce(executorRef.current!, 'rate-' + params.loanId, body, (key) =>
          client.addRatePeriod(params.loanId, body, key),
        );
        await refreshFromServer(true);
      } catch (err) {
        return handleWriteError(err);
      }
    },
    [assertOnlineWrite, summaries, refreshFromServer, handleWriteError],
  );

  const lentSummaries = useMemo(
    () => summaries.filter((s) => s.loan.direction === 'LENT'),
    [summaries],
  );

  const borrowedSummaries = useMemo(
    () => summaries.filter((s) => s.loan.direction === 'BORROWED'),
    [summaries],
  );

  const kpis = portfolio?.kpis ?? EMPTY_KPIS;

  const getLoanSummary = useCallback(
    (loanId: string) => summaries.find((s) => s.loan.id === loanId),
    [summaries],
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
      portfolio,
      previewPayment,
      accountReconciliation,
      history,
      people,
      accounts,
      lentSummaries,
      borrowedSummaries,
      kpis,
      getLoanSummary,
      addPerson,

      addLoan,
      recordPayment,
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
      portfolio,
      previewPayment,
      accountReconciliation,
      history,
      people,
      accounts,
      lentSummaries,
      borrowedSummaries,
      kpis,
      getLoanSummary,
      addPerson,

      addLoan,
      recordPayment,
      changeInterestRate,
      refresh,
      refreshFromServer,
    ],
  );

  return <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>;
}

export function useLedger(): LedgerContextValue {
  const ctx = useContext(LedgerContext);
  if (!ctx) throw new Error('useLedger must be used inside <LedgerProvider>.');
  return ctx;
}
