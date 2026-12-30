import { getIndianFinancialYear, parseLocalDate } from './dates.ts';
import { getActiveEvents } from './interestEngine.ts';
import { formatINR } from './money.ts';
import type {
  Direction,
  EventType,
  LedgerEvent,
  LoanPosition,
  Paise,
  PaymentMethod,
} from './types.ts';

export type AnalyticsGranularity = 'WEEK' | 'MONTH' | 'YEAR';

export interface ReportLoanInput {
  loanId: string;
  personName: string;
  direction: Direction;
  startDate: string;
  position: LoanPosition;
  events: readonly LedgerEvent[];
}

export interface MonthlyInterestBucket {
  /** YYYY-MM */
  month: string;
  interestCollectedPaise: Paise;
  interestPaidPaise: Paise;
  netInterestCashFlowPaise: Paise;
}

export interface PeriodAnalyticsBucket {
  key: string;
  label: string;
  moneyLentPaise: Paise;
  moneyBorrowedPaise: Paise;
  principalRecoveredPaise: Paise;
  principalRepaidPaise: Paise;
  interestEarnedPaise: Paise;
  interestPaidPaise: Paise;
  netInterestCashFlowPaise: Paise;
}

export interface TransactionLogEntry {
  eventId: string;
  effectiveDate: string;
  recordedAtUtc?: string;
  personName: string;
  loanId: string;
  direction: Direction;
  type: EventType;
  paymentMethod?: PaymentMethod;
  referenceNo?: string;
  note?: string;
  isReversed: boolean;
  reversesEventId?: string;
  totalAmountPaise: Paise;
  principalPaise: Paise;
  interestPaise: Paise;
  feePaise: Paise;
  unallocatedCreditPaise: Paise;
}

export interface LedgerReportSummary {
  fyFilter: string | 'ALL';
  availableFys: string[];
  // Cash-basis gross flows in selected period
  principalDisbursedPaise: Paise;
  principalBorrowedPaise: Paise;
  principalRecoveredPaise: Paise;
  principalRepaidPaise: Paise;
  interestCollectedPaise: Paise;
  interestPaidPaise: Paise;
  netInterestCashFlowPaise: Paise;
  // Accrual-basis & current outstanding stock balances (never confused with cash)
  outstandingReceivablePaise: Paise;
  outstandingPayablePaise: Paise;
  accruedReceivablePaise: Paise;
  accruedPayablePaise: Paise;
  unpaidReceivableInterestPaise: Paise;
  unpaidPayableInterestPaise: Paise;
  monthly: MonthlyInterestBucket[];
}

function paiseToDecimalString(paise: Paise): string {
  const isNeg = paise < 0n;
  const abs = isNeg ? -paise : paise;
  const whole = abs / 100n;
  const rem = (abs % 100n).toString().padStart(2, '0');
  return `${isNeg ? '-' : ''}${whole}.${rem}`;
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

/** ISO-8601 week key (YYYY-Www), timezone-free. */
export function getIsoWeekKey(dateStr: string): string {
  const { year, month, day } = parseLocalDate(dateStr);
  const target = new Date(Date.UTC(year, month - 1, day));
  const dayNum = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function getPeriodKeyAndLabel(
  dateStr: string,
  granularity: AnalyticsGranularity
): { key: string; label: string } {
  if (granularity === 'WEEK') {
    const key = getIsoWeekKey(dateStr);
    return { key, label: key.replace('-', ' ') };
  }
  if (granularity === 'YEAR') {
    const key = dateStr.slice(0, 4);
    return { key, label: key };
  }
  const key = dateStr.slice(0, 7);
  return { key, label: key };
}

export function buildPeriodAnalytics(
  loans: readonly ReportLoanInput[],
  granularity: AnalyticsGranularity,
  fyFilter: string | 'ALL' = 'ALL'
): PeriodAnalyticsBucket[] {
  const map = new Map<string, PeriodAnalyticsBucket>();

  for (const item of loans) {
    const activeEvents = getActiveEvents(item.events);
    for (const ev of activeEvents) {
      const fy = getIndianFinancialYear(ev.effectiveDate);
      if (fyFilter !== 'ALL' && fy !== fyFilter) continue;

      const { key, label } = getPeriodKeyAndLabel(ev.effectiveDate, granularity);
      let bucket = map.get(key);
      if (!bucket) {
        bucket = {
          key,
          label,
          moneyLentPaise: 0n,
          moneyBorrowedPaise: 0n,
          principalRecoveredPaise: 0n,
          principalRepaidPaise: 0n,
          interestEarnedPaise: 0n,
          interestPaidPaise: 0n,
          netInterestCashFlowPaise: 0n,
        };
        map.set(key, bucket);
      }

      for (const alloc of ev.allocations) {
        if (alloc.loanId !== item.loanId) continue;

        if (ev.type === 'DISBURSEMENT' || ev.type === 'OPENING_BALANCE') {
          if (alloc.component === 'PRINCIPAL') {
            if (item.direction === 'LENT') bucket.moneyLentPaise += alloc.amountPaise;
            else bucket.moneyBorrowedPaise += alloc.amountPaise;
          }
        } else if (ev.type === 'REPAYMENT') {
          if (alloc.component === 'PRINCIPAL') {
            if (item.direction === 'LENT') bucket.principalRecoveredPaise += alloc.amountPaise;
            else bucket.principalRepaidPaise += alloc.amountPaise;
          } else if (alloc.component === 'INTEREST') {
            if (item.direction === 'LENT') bucket.interestEarnedPaise += alloc.amountPaise;
            else bucket.interestPaidPaise += alloc.amountPaise;
          }
        }
      }

      bucket.netInterestCashFlowPaise =
        bucket.interestEarnedPaise - bucket.interestPaidPaise;
    }
  }

  return Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key));
}

export function buildLedgerReport(
  loans: readonly ReportLoanInput[],
  fyFilter: string | 'ALL' = 'ALL'
): LedgerReportSummary {
  const fySet = new Set<string>();
  const monthlyMap = new Map<string, { collected: Paise; paid: Paise }>();

  let principalDisbursedPaise = 0n;
  let principalBorrowedPaise = 0n;
  let principalRecoveredPaise = 0n;
  let principalRepaidPaise = 0n;
  let interestCollectedPaise = 0n;
  let interestPaidPaise = 0n;

  let outstandingReceivablePaise = 0n;
  let outstandingPayablePaise = 0n;
  let accruedReceivablePaise = 0n;
  let accruedPayablePaise = 0n;
  let unpaidReceivableInterestPaise = 0n;
  let unpaidPayableInterestPaise = 0n;

  for (const item of loans) {
    if (item.direction === 'LENT') {
      outstandingReceivablePaise += item.position.totalOutstandingPaise;
      accruedReceivablePaise += item.position.interestAccruedPaise;
      unpaidReceivableInterestPaise += item.position.interestUnpaidPaise;
    } else {
      outstandingPayablePaise += item.position.totalOutstandingPaise;
      accruedPayablePaise += item.position.interestAccruedPaise;
      unpaidPayableInterestPaise += item.position.interestUnpaidPaise;
    }

    const activeEvents = getActiveEvents(item.events);
    for (const ev of activeEvents) {
      const fy = getIndianFinancialYear(ev.effectiveDate);
      fySet.add(fy);
      if (fyFilter !== 'ALL' && fy !== fyFilter) continue;

      const monthKey = ev.effectiveDate.slice(0, 7);
      const bucket = monthlyMap.get(monthKey) ?? { collected: 0n, paid: 0n };

      for (const alloc of ev.allocations) {
        if (alloc.loanId !== item.loanId) continue;

        if (ev.type === 'DISBURSEMENT' || ev.type === 'OPENING_BALANCE') {
          if (alloc.component === 'PRINCIPAL') {
            if (item.direction === 'LENT') principalDisbursedPaise += alloc.amountPaise;
            else principalBorrowedPaise += alloc.amountPaise;
          }
        } else if (ev.type === 'REPAYMENT') {
          if (alloc.component === 'PRINCIPAL') {
            if (item.direction === 'LENT') principalRecoveredPaise += alloc.amountPaise;
            else principalRepaidPaise += alloc.amountPaise;
          } else if (alloc.component === 'INTEREST') {
            if (item.direction === 'LENT') {
              interestCollectedPaise += alloc.amountPaise;
              bucket.collected += alloc.amountPaise;
            } else {
              interestPaidPaise += alloc.amountPaise;
              bucket.paid += alloc.amountPaise;
            }
          }
        }
      }

      if (bucket.collected > 0n || bucket.paid > 0n) {
        monthlyMap.set(monthKey, bucket);
      }
    }
  }

  const monthly: MonthlyInterestBucket[] = Array.from(monthlyMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, v]) => ({
      month,
      interestCollectedPaise: v.collected,
      interestPaidPaise: v.paid,
      netInterestCashFlowPaise: v.collected - v.paid,
    }));

  const availableFys = Array.from(fySet).sort((a, b) => b.localeCompare(a));

  return {
    fyFilter,
    availableFys,
    principalDisbursedPaise,
    principalBorrowedPaise,
    principalRecoveredPaise,
    principalRepaidPaise,
    interestCollectedPaise,
    interestPaidPaise,
    netInterestCashFlowPaise: interestCollectedPaise - interestPaidPaise,
    outstandingReceivablePaise,
    outstandingPayablePaise,
    accruedReceivablePaise,
    accruedPayablePaise,
    unpaidReceivableInterestPaise,
    unpaidPayableInterestPaise,
    monthly,
  };
}

export function buildTransactionLog(
  loans: readonly ReportLoanInput[],
  options?: {
    search?: string;
    filter?: 'ALL' | 'LENT' | 'BORROWED' | 'REVERSED';
  }
): TransactionLogEntry[] {
  const entries: TransactionLogEntry[] = [];
  const search = options?.search?.trim().toLowerCase() ?? '';
  const filter = options?.filter ?? 'ALL';

  for (const item of loans) {
    const reversedIds = new Set<string>();
    for (const ev of item.events) {
      if (ev.type === 'REVERSAL' && ev.reversesEventId) {
        reversedIds.add(ev.reversesEventId);
      }
    }

    for (const ev of item.events) {
      const isReversed = reversedIds.has(ev.id);
      if (filter === 'LENT' && item.direction !== 'LENT') continue;
      if (filter === 'BORROWED' && item.direction !== 'BORROWED') continue;
      if (filter === 'REVERSED' && !isReversed && ev.type !== 'REVERSAL') continue;

      let principalPaise = 0n;
      let interestPaise = 0n;
      let feePaise = 0n;
      let unallocatedCreditPaise = 0n;

      for (const alloc of ev.allocations) {
        if (alloc.loanId !== item.loanId) continue;
        if (alloc.component === 'PRINCIPAL') principalPaise += alloc.amountPaise;
        else if (alloc.component === 'INTEREST') interestPaise += alloc.amountPaise;
        else if (alloc.component === 'FEE') feePaise += alloc.amountPaise;
        else if (alloc.component === 'UNALLOCATED_CREDIT') {
          unallocatedCreditPaise += alloc.amountPaise;
        }
      }

      const totalAmountPaise =
        principalPaise + interestPaise + feePaise + unallocatedCreditPaise;

      const entry: TransactionLogEntry = {
        eventId: ev.id,
        effectiveDate: ev.effectiveDate,
        recordedAtUtc: ev.recordedAtUtc,
        personName: item.personName,
        loanId: item.loanId,
        direction: item.direction,
        type: ev.type,
        paymentMethod: ev.paymentMethod,
        referenceNo: ev.referenceNo,
        note: ev.note,
        isReversed,
        reversesEventId: ev.reversesEventId,
        totalAmountPaise,
        principalPaise,
        interestPaise,
        feePaise,
        unallocatedCreditPaise,
      };

      if (search.length > 0) {
        const haystack = [
          entry.personName,
          entry.loanId,
          entry.type,
          entry.direction,
          entry.paymentMethod ?? '',
          entry.referenceNo ?? '',
          entry.note ?? '',
          entry.effectiveDate,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) continue;
      }

      entries.push(entry);
    }
  }

  return entries.sort((a, b) => {
    const dateCmp = b.effectiveDate.localeCompare(a.effectiveDate);
    if (dateCmp !== 0) return dateCmp;
    return (b.recordedAtUtc ?? b.eventId).localeCompare(a.recordedAtUtc ?? a.eventId);
  });
}

/** Generate a clean WhatsApp/text summary string backed strictly by ledger totals. */
export function formatShareableSummary(
  report: LedgerReportSummary,
  asOfDate: string
): string {
  const periodLabel = report.fyFilter === 'ALL' ? 'All Time' : report.fyFilter;
  return [
    `BaddiVyaapaar Ledger Summary (${periodLabel})`,
    `As of: ${asOfDate}`,
    '',
    'Cash Basis (Actual Movements):',
    `- Principal Lent: ${formatINR(report.principalDisbursedPaise)}`,
    `- Principal Recovered: ${formatINR(report.principalRecoveredPaise)}`,
    `- Principal Borrowed: ${formatINR(report.principalBorrowedPaise)}`,
    `- Principal Repaid: ${formatINR(report.principalRepaidPaise)}`,
    `- Interest Collected: ${formatINR(report.interestCollectedPaise)}`,
    `- Interest Paid: ${formatINR(report.interestPaidPaise)}`,
    `- Net Interest Cash Flow: ${formatINR(report.netInterestCashFlowPaise)}`,
    '',
    'Outstanding & Accrual Basis (Current Stock):',
    `- Total Receivable: ${formatINR(report.outstandingReceivablePaise)}`,
    `- Total Payable: ${formatINR(report.outstandingPayablePaise)}`,
    `- Accrued Receivable: ${formatINR(report.accruedReceivablePaise)} (Unpaid: ${formatINR(report.unpaidReceivableInterestPaise)})`,
    `- Accrued Payable: ${formatINR(report.accruedPayablePaise)} (Unpaid: ${formatINR(report.unpaidPayableInterestPaise)})`,
  ].join('\n');
}

/** Generate RFC-4180 CSV statement of active posted ledger allocations. */
export function generateLedgerCsv(
  loans: readonly ReportLoanInput[],
  fyFilter: string | 'ALL' = 'ALL'
): string {
  const header = [
    'date',
    'financial_year',
    'person',
    'direction',
    'loan_id',
    'event_id',
    'event_type',
    'component',
    'amount_inr',
    'payment_method',
    'reference_no',
    'note',
  ].join(',');

  const rows: string[] = [header];

  for (const item of loans) {
    const activeEvents = getActiveEvents(item.events);
    for (const ev of activeEvents) {
      const fy = getIndianFinancialYear(ev.effectiveDate);
      if (fyFilter !== 'ALL' && fy !== fyFilter) continue;

      for (const alloc of ev.allocations) {
        if (alloc.loanId !== item.loanId) continue;
        rows.push(
          [
            ev.effectiveDate,
            fy,
            csvEscape(item.personName),
            item.direction,
            item.loanId,
            ev.id,
            ev.type,
            alloc.component,
            paiseToDecimalString(alloc.amountPaise),
            ev.paymentMethod ?? '',
            csvEscape(ev.referenceNo ?? ''),
            csvEscape(ev.note ?? ''),
          ].join(',')
        );
      }
    }
  }

  return rows.join('\n');
}
