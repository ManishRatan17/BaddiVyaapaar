import { getIndianFinancialYear } from './dates.ts';
import { getActiveEvents } from './interestEngine.ts';
import { formatINR } from './money.ts';
import type { Direction, LedgerEvent, LoanPosition, Paise } from './types.ts';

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
  // Accrual-basis / current stock balances (never confused with cash)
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

  let accruedReceivablePaise = 0n;
  let accruedPayablePaise = 0n;
  let unpaidReceivableInterestPaise = 0n;
  let unpaidPayableInterestPaise = 0n;

  for (const item of loans) {
    if (item.direction === 'LENT') {
      accruedReceivablePaise += item.position.interestAccruedPaise;
      unpaidReceivableInterestPaise += item.position.interestUnpaidPaise;
    } else {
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
    accruedReceivablePaise,
    accruedPayablePaise,
    unpaidReceivableInterestPaise,
    unpaidPayableInterestPaise,
    monthly,
  };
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
    'Accrual Basis (Current Stock):',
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
