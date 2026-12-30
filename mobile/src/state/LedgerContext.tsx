import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { openExpoSqliteExecutor } from '@/src/db/expoSqliteAdapter';
import { runMigrations } from '@/src/db/migrate';
import { createRepositories } from '@/src/db/repositories';
import type { AccountRecord, AccountType, LoanRecord, PersonRecord, SqlExecutor } from '@/src/db/types';
import { assertNotFutureDate } from '@/src/domain/dates';
import {
  computeLoanPosition,
  validateRepaymentAgainstPosition,
} from '@/src/domain/interestEngine';
import {
  assertOnOrAfterDate,
  canDeletePerson,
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

interface LedgerContextValue {
  ready: boolean;
  error: string | null;
  isWebFallback: boolean;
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

const LedgerContext = createContext<LedgerContextValue | null>(null);

export function LedgerProvider({ children }: { children: React.ReactNode }) {
  const executorRef = useRef<SqlExecutor | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [people, setPeople] = useState<PersonRecord[]>([]);
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [summaries, setSummaries] = useState<LoanSummary[]>([]);

  const isWebFallback = Platform.OS === 'web';

  const loadAll = useCallback(async (executor: SqlExecutor) => {
    const repos = createRepositories(executor);
    const asOfDate = getTodayLocalDate();

    // Ensure default Cash, Bank, and UPI accounts exist for seamless payment source tracking.
    let activeAccounts = await repos.accounts.list();
    if (activeAccounts.length === 0) {
      const defaults: ReadonlyArray<{ id: string; name: string; type: AccountType }> = [
        { id: 'acc-cash', name: 'Cash', type: 'CASH' },
        { id: 'acc-bank', name: 'Bank', type: 'BANK' },
        { id: 'acc-upi', name: 'UPI', type: 'UPI' },
      ];
      for (const acc of defaults) {
        const existing = await repos.accounts.getById(acc.id);
        if (!existing) {
          await repos.accounts.create({
            id: acc.id,
            name: acc.name,
            type: acc.type,
            openingBalancePaise: 0n,
          });
        }
      }
      activeAccounts = await repos.accounts.list();
    }

    // Load archived/soft-deleted people too so their financial records, loans, and reports stay intact.
    const [allPeopleIncludingDeleted, lentLoans, borrowedLoans] = await Promise.all([
      repos.people.list(undefined, true),
      repos.loans.listByDirection('LENT'),
      repos.loans.listByDirection('BORROWED'),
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
  }, []);

  useEffect(() => {
    let active = true;

    async function init() {
      if (isWebFallback) {
        if (active) {
          setError('SQLite persistence runs on Android/iOS (Expo Go or Dev Build). Web preview shows empty state.');
          setReady(true);
        }
        return;
      }

      try {
        const executor = await openExpoSqliteExecutor();
        await runMigrations(executor);
        if (!active) return;
        executorRef.current = executor;
        await loadAll(executor);
        if (active) setReady(true);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to initialize database.');
          setReady(true);
        }
      }
    }

    init();
    return () => {
      active = false;
    };
  }, [isWebFallback, loadAll]);

  const refresh = useCallback(async () => {
    if (!executorRef.current) return;
    await loadAll(executorRef.current);
  }, [loadAll]);

  const addPerson = useCallback(
    async (input: { name: string; phone?: string; notes?: string }) => {
      if (!executorRef.current) throw new Error('Database not ready.');
      const trimmedName = input.name.trim();
      if (trimmedName.length < 2) {
        throw new Error('Name must be at least 2 characters.');
      }
      const phoneCheck = validateIndianPhone(input.phone);
      if (!phoneCheck.ok) {
        throw new Error(phoneCheck.error);
      }
      const repos = createRepositories(executorRef.current);
      const created = await repos.people.create({
        id: makeId('person'),
        name: trimmedName,
        phone: phoneCheck.normalized,
        notes: input.notes,
      });
      await loadAll(executorRef.current);
      return created;
    },
    [loadAll]
  );

  const addAccount = useCallback(
    async (input: { name: string; type: AccountType; openingBalancePaise?: Paise }) => {
      if (!executorRef.current) throw new Error('Database not ready.');
      const trimmedName = input.name.trim();
      if (trimmedName.length < 2) {
        throw new Error('Account name must be at least 2 characters.');
      }
      const repos = createRepositories(executorRef.current);
      const created = await repos.accounts.create({
        id: makeId('acc'),
        name: trimmedName,
        type: input.type,
        openingBalancePaise: input.openingBalancePaise ?? 0n,
      });
      await loadAll(executorRef.current);
      return created;
    },
    [loadAll]
  );

  const softDeletePerson = useCallback(
    async (personId: string) => {
      if (!executorRef.current) throw new Error('Database not ready.');
      const personLoans = summaries.filter((s) => s.person.id === personId);
      const personName =
        people.find((p) => p.id === personId)?.name ?? 'this person';

      // Strictly block deleting a person with any due balance or ongoing active loan.
      const deleteCheck = canDeletePerson(
        personName,
        personLoans.map((s) => ({
          status: s.loan.status,
          totalOutstandingPaise: s.position.totalOutstandingPaise,
          principalOutstandingPaise: s.position.principalOutstandingPaise,
          interestUnpaidPaise: s.position.interestUnpaidPaise,
        }))
      );
      if (!deleteCheck.ok) {
        throw new Error(deleteCheck.error);
      }

      const repos = createRepositories(executorRef.current);
      await repos.people.softDelete(personId);
      await loadAll(executorRef.current);
    },
    [loadAll, summaries, people]
  );

  const addLoan = useCallback(
    async (input: AddLoanFormInput) => {
      if (!executorRef.current) throw new Error('Database not ready.');
      assertNotFutureDate(input.startDate, getTodayLocalDate(), 'Disbursement date');
      const rateCheck = validateInterestRate(input.ratePpm, input.ratePeriod);
      if (!rateCheck.ok) {
        throw new Error(rateCheck.error);
      }
      const repos = createRepositories(executorRef.current);
      const loanId = makeId('loan');
      const eventId = makeId('tx');
      const created = await repos.loans.create({
        id: loanId,
        personId: input.personId,
        direction: input.direction,
        agreedPrincipalPaise: input.principalPaise,
        interestMethod: input.interestMethod,
        dayCountConvention: input.dayCountConvention,
        startDate: input.startDate,
        maturityDate: input.maturityDate,
        ratePeriodId: makeId('rp'),
        initialRatePpm: input.ratePpm,
        initialRatePeriod: input.ratePeriod,
        notes: input.notes,
        initialDisbursement: {
          eventId,
          idempotencyKey: `idem-${eventId}`,
          effectiveDate: input.startDate,
          paymentMethod: input.paymentMethod,
          accountId: input.accountId,
          referenceNo: input.referenceNo,
          amountPaise: input.principalPaise,
        },
      });
      await loadAll(executorRef.current);
      return created;
    },
    [loadAll]
  );

  const recordPayment = useCallback(
    async (input: RecordPaymentFormInput) => {
      if (!executorRef.current) throw new Error('Database not ready.');
      assertNotFutureDate(input.effectiveDate, getTodayLocalDate(), 'Payment date');
      const repos = createRepositories(executorRef.current);

      const loan = await repos.loans.getById(input.loanId);
      if (!loan) {
        throw new Error('Loan not found.');
      }
      assertOnOrAfterDate(
        input.effectiveDate,
        loan.startDate,
        'Payment date',
        'loan start date'
      );

      // Strictly enforce repayment cannot exceed outstanding principal + unpaid accrued interest + unpaid fees
      const [terms, existingEvents] = await Promise.all([
        repos.loans.getTerms(input.loanId),
        repos.ledger.listEventsForLoan(input.loanId),
      ]);
      if (!terms) {
        throw new Error('Loan not found.');
      }
      const positionAsOf = computeLoanPosition(terms, existingEvents, input.effectiveDate);
      const validation = validateRepaymentAgainstPosition(positionAsOf, {
        principalPaise: input.principalPaise,
        interestPaise: input.interestPaise,
        feePaise: input.feePaise,
        unallocatedCreditPaise: input.unallocatedCreditPaise,
      });
      if (!validation.ok) {
        throw new Error(validation.error);
      }

      const eventId = makeId('tx');
      const allocations = [];

      if (input.feePaise > 0n) {
        allocations.push({
          id: makeId('alloc'),
          loanId: input.loanId,
          accountId: input.accountId,
          component: 'FEE' as const,
          amountPaise: input.feePaise,
        });
      }
      if (input.interestPaise > 0n) {
        allocations.push({
          id: makeId('alloc'),
          loanId: input.loanId,
          accountId: input.accountId,
          component: 'INTEREST' as const,
          amountPaise: input.interestPaise,
        });
      }
      if (input.principalPaise > 0n) {
        allocations.push({
          id: makeId('alloc'),
          loanId: input.loanId,
          accountId: input.accountId,
          component: 'PRINCIPAL' as const,
          amountPaise: input.principalPaise,
        });
      }
      if (input.unallocatedCreditPaise > 0n) {
        allocations.push({
          id: makeId('alloc'),
          loanId: input.loanId,
          accountId: input.accountId,
          component: 'UNALLOCATED_CREDIT' as const,
          amountPaise: input.unallocatedCreditPaise,
        });
      }

      if (allocations.length === 0) {
        throw new Error('Enter at least one positive allocation amount.');
      }

      await repos.ledger.postTransaction({
        id: eventId,
        idempotencyKey: `idem-${eventId}`,
        type: 'REPAYMENT',
        effectiveDate: input.effectiveDate,
        paymentMethod: input.paymentMethod,
        referenceNo: input.referenceNo,
        note: input.note,
        allocations,
      });

      await loadAll(executorRef.current);
    },
    [loadAll]
  );

  const addPrincipalTopUp = useCallback(
    async (params: {
      loanId: string;
      amountPaise: Paise;
      effectiveDate: LocalDate;
      paymentMethod: PaymentMethod;
      accountId?: string;
      referenceNo?: string;
      note?: string;
    }) => {
      if (!executorRef.current) throw new Error('Database not ready.');
      assertNotFutureDate(params.effectiveDate, getTodayLocalDate(), 'Principal top-up date');
      if (params.amountPaise <= 0n) {
        throw new Error('Top-up principal must be greater than ₹0.');
      }
      const repos = createRepositories(executorRef.current);
      const loan = await repos.loans.getById(params.loanId);
      if (!loan) {
        throw new Error('Loan not found.');
      }
      assertOnOrAfterDate(
        params.effectiveDate,
        loan.startDate,
        'Principal top-up date',
        'loan start date'
      );

      const eventId = makeId('tx');
      await repos.ledger.postTransaction({
        id: eventId,
        idempotencyKey: `idem-${eventId}`,
        type: 'DISBURSEMENT',
        effectiveDate: params.effectiveDate,
        paymentMethod: params.paymentMethod,
        referenceNo: params.referenceNo,
        note: params.note ?? 'Additional principal',
        allocations: [
          {
            id: makeId('alloc'),
            loanId: params.loanId,
            accountId: params.accountId,
            component: 'PRINCIPAL',
            amountPaise: params.amountPaise,
          },
        ],
      });
      await loadAll(executorRef.current);
    },
    [loadAll]
  );

  const changeInterestRate = useCallback(
    async (params: {
      loanId: string;
      effectiveFrom: LocalDate;
      ratePpm: RatePpm;
      ratePeriod: RatePeriod;
      reason?: string;
    }) => {
      if (!executorRef.current) throw new Error('Database not ready.');
      const repos = createRepositories(executorRef.current);
      const loan = await repos.loans.getById(params.loanId);
      if (!loan) {
        throw new Error('Loan not found.');
      }
      assertOnOrAfterDate(
        params.effectiveFrom,
        loan.startDate,
        'Rate change date',
        'loan start date'
      );
      const rateCheck = validateInterestRate(params.ratePpm, params.ratePeriod);
      if (!rateCheck.ok) {
        throw new Error(rateCheck.error);
      }
      const existingTerms = await repos.loans.getTerms(params.loanId);
      if (existingTerms?.ratePeriods.some((rp) => rp.effectiveFrom === params.effectiveFrom)) {
        throw new Error(
          `A rate period already exists starting on ${params.effectiveFrom}. Choose a different date.`
        );
      }
      await repos.loans.addRatePeriod({
        id: makeId('rp'),
        loanId: params.loanId,
        effectiveFrom: params.effectiveFrom,
        ratePpm: params.ratePpm,
        ratePeriod: params.ratePeriod,
        reason: params.reason,
      });
      await loadAll(executorRef.current);
    },
    [loadAll]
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
    if (summaries.length === 0) return EMPTY_KPIS;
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

    return {
      asOfDate: getTodayLocalDate(),
      totalReceivablePrincipalPaise,
      totalReceivableInterestUnpaidPaise,
      totalReceivablePaise: totalReceivablePrincipalPaise + totalReceivableInterestUnpaidPaise,
      interestCollectedPaise,
      totalPayablePrincipalPaise,
      totalPayableInterestUnpaidPaise,
      totalPayablePaise: totalPayablePrincipalPaise + totalPayableInterestUnpaidPaise,
      interestPaidPaise,
      netInterestCashFlowPaise: interestCollectedPaise - interestPaidPaise,
      lentCount: lentSummaries.length,
      borrowedCount: borrowedSummaries.length,
    };
  }, [summaries, lentSummaries.length, borrowedSummaries.length]);

  const getLoanSummary = useCallback(
    (loanId: string) => summaries.find((s) => s.loan.id === loanId),
    [summaries]
  );

  const value = useMemo<LedgerContextValue>(
    () => ({
      ready,
      error,
      isWebFallback,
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
    }),
    [
      ready,
      error,
      isWebFallback,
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
    ]
  );

  return <LedgerContext.Provider value={value}>{children}</LedgerContext.Provider>;
}

export function useLedger(): LedgerContextValue {
  const ctx = useContext(LedgerContext);
  if (!ctx) throw new Error('useLedger must be used inside <LedgerProvider>.');
  return ctx;
}
