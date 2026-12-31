import { getIndianFinancialYear } from './dates.ts';
import { getActiveEvents } from './events.ts';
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
