import type { QueryResultRow } from 'pg';
import { balance } from './reads.ts';
import { LedgerError, type Movement, type Rate } from './interest.ts';

function financialYear(date: string) {
  const y = Number(date.slice(0, 4)) - (date.slice(5, 7) < '04' ? 1 : 0);
  return 'FY ' + y + '-' + String((y + 1) % 100).padStart(2, '0');
}
function flows() {
  return {
    principalDisbursedPaise: 0n,
    principalBorrowedPaise: 0n,
    principalRecoveredPaise: 0n,
    principalRepaidPaise: 0n,
    interestCollectedPaise: 0n,
    interestPaidPaise: 0n,
  };
}
function stats() {
  return {
    lentMainPaise: 0n,
    lentUnpaidIntPaise: 0n,
    lentIntReceivedPaise: 0n,
    lentExpectedPaise: 0n,
    borrowedMainPaise: 0n,
    borrowedUnpaidIntPaise: 0n,
    borrowedIntPaidPaise: 0n,
    borrowedExpectedPaise: 0n,
    netPaise: 0n,
  };
}
function monthly(position: bigint, rate?: Rate) {
  if (!rate) return 0n;
  const denominator = rate.period === 'ANNUAL' ? 12000000n : 1000000n;
  return (position * BigInt(rate.ppm) + denominator / 2n) / denominator;
}

// Input comes from the owner-scoped active ledger in the same read snapshot.
export function portfolio(rows: QueryResultRow[], today: string) {
  const months: Record<string, ReturnType<typeof stats>> = { ALL: stats() };
  const people: Record<string, { lentPaise: bigint; borrowedPaise: bigint; loanCount: number }> =
    Object.create(null);
  const activity: Record<
    string,
    Record<
      string,
      {
        principalOutstandingPaise: string;
        interestUnpaidPaise: string;
        totalOutstandingPaise: string;
      }
    >
  > = Object.create(null);
  const positions: Record<string, unknown> = Object.create(null);
  const years: Record<string, ReturnType<typeof flows>> = { ALL: flows() };
  const cash: Record<string, { interestCollectedPaise: bigint; interestPaidPaise: bigint }> = {};
  const invalidLoans: Array<{ loanId: string; code: string }> = [];
  let accruedReceivablePaise = 0n,
    accruedPayablePaise = 0n,
    lentCount = 0,
    borrowedCount = 0;
  for (let i = 0; i < 12; i++) {
    const d = new Date(today.slice(0, 7) + '-01T00:00:00Z');
    d.setUTCMonth(d.getUTCMonth() - i);
    months[d.toISOString().slice(0, 7)] = stats();
  }
  for (const row of rows) {
    months[row.start_date.slice(0, 7)] ??= stats();
    for (const e of row.movements as Movement[])
      if (e.date <= today) months[e.date.slice(0, 7)] ??= stats();
  }
  const dates = Object.keys(months).map((m) => {
    if (m === 'ALL' || m === today.slice(0, 7)) return [m, today];
    const d = new Date(m + '-01T00:00:00Z');
    d.setUTCMonth(d.getUTCMonth() + 1, 0);
    return [m, d.toISOString().slice(0, 10)];
  });
  for (const row of rows) {
    // Validate balances before mutating any aggregate buckets (BUG-03):
    // one invalid loan must never crash the portfolio report or pollute totals.
    let current: ReturnType<typeof balance>;
    const monthBalances: Array<[string, string, ReturnType<typeof balance>]> = [];
    try {
      current = balance(row, today);
      for (const [m, date] of dates) {
        if (date < row.start_date) continue;
        const b = date === today ? current : balance(row, date);
        monthBalances.push([m, date, b]);
      }
    } catch (err) {
      if (err instanceof LedgerError) {
        invalidLoans.push({ loanId: row.id, code: err.message });
        continue;
      }
      throw err;
    }

    const lent = row.direction === 'LENT';
    let disbursed = 0n,
      repaid = 0n,
      written = 0n,
      paid = 0n,
      waived = 0n;
    for (const e of row.movements as Movement[]) {
      if (e.date > today) continue;
      const m = e.date.slice(0, 7),
        v = BigInt(e.amount);
      const fy = (years[financialYear(e.date)] ??= flows());
      if (e.component === 'PRINCIPAL') {
        if (e.kind === 'DISBURSEMENT' || e.kind === 'OPENING_BALANCE') {
          disbursed += v;
          for (const f of [years.ALL, fy])
            f[lent ? 'principalDisbursedPaise' : 'principalBorrowedPaise'] += v;
        } else if (e.kind === 'REPAYMENT') {
          repaid += v;
          for (const f of [years.ALL, fy])
            f[lent ? 'principalRecoveredPaise' : 'principalRepaidPaise'] += v;
        } else written += v;
      } else if (e.component === 'INTEREST') {
        if (e.kind !== 'REPAYMENT') {
          waived += v;
          continue;
        }
        paid += v;
        const bucket = (cash[m] ??= { interestCollectedPaise: 0n, interestPaidPaise: 0n });
        for (const f of [years.ALL, fy, bucket])
          f[lent ? 'interestCollectedPaise' : 'interestPaidPaise'] += v;
        for (const f of [months.ALL, months[m]])
          f[lent ? 'lentIntReceivedPaise' : 'borrowedIntPaidPaise'] += v;
      }
    }
    const person = (people[row.person_id] ??= { lentPaise: 0n, borrowedPaise: 0n, loanCount: 0 });
    person[lent ? 'lentPaise' : 'borrowedPaise'] += BigInt(current.totalDuePaise);
    person.loanCount++;
    const activeMonths = new Set((row.movements as Movement[]).map((e) => e.date.slice(0, 7)));
    for (const [m, date, b] of monthBalances) {
      if (activeMonths.has(m)) {
        (activity[m] ??= Object.create(null))[row.id] = {
          principalOutstandingPaise: b.principalPaise,
          interestUnpaidPaise: b.interestPaise,
          totalOutstandingPaise: b.totalDuePaise,
        };
      }
      const p = BigInt(b.principalPaise),
        i = BigInt(b.interestPaise),
        f = months[m];
      const rate = (row.rates as Rate[]).filter((r) => r.date <= date).at(-1);
      // REM-03: FLAT_SIMPLE expected monthly interest is based on original disbursed principal
      // as of `date` while remaining principal > 0, and drops to 0 once settled.
      const disbursedAsOfDate =
        row.interest_method === 'FLAT_SIMPLE' && p > 0n
          ? (row.movements as Movement[])
              .filter(
                (e) =>
                  e.date <= date &&
                  e.component === 'PRINCIPAL' &&
                  (e.kind === 'DISBURSEMENT' || e.kind === 'OPENING_BALANCE'),
              )
              .reduce((sum, e) => sum + BigInt(e.amount), 0n)
          : p;
      f[lent ? 'lentMainPaise' : 'borrowedMainPaise'] += p;
      f[lent ? 'lentUnpaidIntPaise' : 'borrowedUnpaidIntPaise'] += i;
      f[lent ? 'lentExpectedPaise' : 'borrowedExpectedPaise'] += monthly(disbursedAsOfDate, rate);
      f.netPaise = f.lentMainPaise - f.borrowedMainPaise;
    }
    const accrued = BigInt(current.interestPaise) + paid + waived;
    if (lent) accruedReceivablePaise += accrued;
    else accruedPayablePaise += accrued;
    if (row.status === 'ACTIVE' && current.totalDuePaise !== '0') {
      if (lent) lentCount++;
      else borrowedCount++;
    }
    positions[row.id] = {
      settled: row.status === 'SETTLED' || (disbursed > 0n && current.totalDuePaise === '0'),
      loanId: row.id,
      direction: row.direction,
      asOfDate: today,
      principalDisbursedPaise: disbursed,
      principalRepaidPaise: repaid,
      principalWrittenOffPaise: written,
      principalOutstandingPaise: current.principalPaise,
      interestAccruedPaise: accrued,
      interestPaidPaise: paid,
      interestWaivedPaise: waived,
      interestUnpaidPaise: current.interestPaise,
      interestOverpaidCreditPaise: 0n,
      feesChargedPaise: 0n,
      feesPaidPaise: 0n,
      unallocatedCreditPaise: 0n,
      totalOutstandingPaise: current.totalDuePaise,
      segments: [],
    };
  }
  const all = months.ALL;
  const kpis = {
    asOfDate: today,
    lentCount,
    borrowedCount,
    totalReceivablePrincipalPaise: all.lentMainPaise,
    totalReceivableInterestUnpaidPaise: all.lentUnpaidIntPaise,
    totalReceivablePaise: all.lentMainPaise + all.lentUnpaidIntPaise,
    totalPayablePrincipalPaise: all.borrowedMainPaise,
    totalPayableInterestUnpaidPaise: all.borrowedUnpaidIntPaise,
    totalPayablePaise: all.borrowedMainPaise + all.borrowedUnpaidIntPaise,
    interestCollectedPaise: all.lentIntReceivedPaise,
    interestPaidPaise: all.borrowedIntPaidPaise,
    netInterestCashFlowPaise: all.lentIntReceivedPaise - all.borrowedIntPaidPaise,
  };
  const availableFys = Object.keys(years)
    .filter((y) => y !== 'ALL')
    .sort()
    .reverse();
  const reports = Object.fromEntries(
    Object.entries(years).map(([fyFilter, f]) => [
      fyFilter,
      {
        ...f,
        fyFilter,
        availableFys,
        netInterestCashFlowPaise: f.interestCollectedPaise - f.interestPaidPaise,
        outstandingReceivablePaise: kpis.totalReceivablePaise,
        outstandingPayablePaise: kpis.totalPayablePaise,
        accruedReceivablePaise,
        accruedPayablePaise,
        unpaidReceivableInterestPaise: all.lentUnpaidIntPaise,
        unpaidPayableInterestPaise: all.borrowedUnpaidIntPaise,
        monthly: Object.keys(cash)
          .sort()
          .filter((m) => fyFilter === 'ALL' || financialYear(m) === fyFilter)
          .map((month) => ({
            month,
            ...cash[month],
            netInterestCashFlowPaise:
              cash[month].interestCollectedPaise - cash[month].interestPaidPaise,
          })),
      },
    ]),
  );
  return JSON.parse(
    JSON.stringify(
      {
        kpis,
        months,
        reports,
        positions,
        people,
        activity,
        ...(invalidLoans.length > 0 ? { invalidLoans } : {}),
      },
      (_, v) => (typeof v === 'bigint' ? String(v) : v),
    ),
  );
}
