export class LedgerError extends Error {
  status: number;
  constructor(code: string, status = 409) {
    super(code);
    this.status = status;
  }
}

// Common multiple of all calendar month lengths. No rounding per day or segment.
const month = 377580n;
const units = month * 365n * 366n * 360n;
const scale = units * 1000000n;
const round = (units: bigint) => (units + scale / 2n) / scale;

function fraction(from: string, until: string) {
  const [year, m, day] = from.split('-').map(Number);
  const [endYear, endM, endDay] = until.split('-').map(Number);
  const days = (y: number, n: number) => BigInt(new Date(Date.UTC(y, n, 0)).getUTCDate());
  const months = (endYear - year) * 12 + endM - m;
  return (
    BigInt(months) * month +
    BigInt(endDay - 1) * (month / days(endYear, endM)) -
    BigInt(day - 1) * (month / days(year, m))
  );
}

export type Movement = {
  date: string;
  kind: string;
  component: string;
  amount: string;
};
export type Rate = { date: string; ppm: string; period: string };

type Terms = { convention: string; flat: boolean; includeStart: boolean };
const standard = { convention: 'CALENDAR_MONTH', flat: false, includeStart: true };
const daysBetween = (a: string, b: string) => BigInt((Date.parse(b) - Date.parse(a)) / 86400000);

function periodFraction(from: string, to: string, convention: string, period: string) {
  if (convention === 'CALENDAR_MONTH') {
    if (period !== 'MONTHLY' && period !== 'ANNUAL') throw new LedgerError('UNSUPPORTED_RATE');
    return fraction(from, to) * (units / (period === 'MONTHLY' ? month : month * 12n));
  }
  if (convention === 'THIRTY_DAY_MONTH')
    return daysBetween(from, to) * (units / (period === 'MONTHLY' ? 30n : 360n));
  const annual = period === 'MONTHLY' ? 12n : 1n;
  if (convention === 'ACTUAL_365') return annual * daysBetween(from, to) * (units / 365n);
  if (convention !== 'ACTUAL_ACTUAL') throw new LedgerError('UNSUPPORTED_LOAN_TERMS');
  const elapsed = (date: string) => {
    const year = Number(date.slice(0, 4));
    const yearDays = new Date(Date.UTC(year, 1, 29)).getUTCDate() === 29 ? 366n : 365n;
    return BigInt(year) * units + daysBetween(date.slice(0, 4) + '-01-01', date) * (units / yearDays);
  };
  return annual * (elapsed(to) - elapsed(from));
}

export function position(
  start: string,
  rates: Rate[],
  movements: Movement[],
  asOf: string,
  terms: Terms = standard,
) {
  let principal = 0n;
  let disbursed = 0n;
  let period = 'MONTHLY';
  let accrued = 0n;
  let paid = 0n;
  let rate = 0n;
  let cursor = start;
  const events = [...rates, ...movements]
    .filter((e) => e.date <= asOf)
    .sort((a, b) => {
      const dateCmp = a.date.localeCompare(b.date);
      if (dateCmp !== 0) return dateCmp;
      // Apply rate changes before movements sharing the same effective date.
      const aRate = 'ppm' in a ? 0 : 1;
      const bRate = 'ppm' in b ? 0 : 1;
      return aRate - bRate;
    });
  if (asOf >= start && !rates.some((r) => r.date === start)) throw new LedgerError('MISSING_RATE');
  const advance = (date: string) => {
    if (date < cursor) throw new LedgerError('INVALID_HISTORY');
    const base = terms.flat && principal > 0n ? disbursed : principal;
    accrued += base * rate * periodFraction(cursor, date, terms.convention, period);
    cursor = date;
  };
  for (const e of events) {
    advance(e.date);
    if ('ppm' in e) {
      if (e.period !== 'MONTHLY' && e.period !== 'ANNUAL')
        throw new LedgerError('UNSUPPORTED_RATE');
      period = e.period;
      rate = BigInt(e.ppm);
      continue;
    }
    const amount = BigInt(e.amount);
    if (e.component === 'PRINCIPAL' && ['DISBURSEMENT', 'OPENING_BALANCE'].includes(e.kind)) {
      principal += amount;
      disbursed += amount;
    } else if (['REPAYMENT', 'WAIVER', 'WRITE_OFF'].includes(e.kind)) {
      if (e.component === 'INTEREST') paid += amount;
      else if (e.component === 'PRINCIPAL') principal -= amount;
      else throw new LedgerError('UNSUPPORTED_ALLOCATION');
    } else throw new LedgerError('UNSUPPORTED_ALLOCATION');
  }
  if (asOf >= start)
    advance(
      terms.includeStart ? asOf : new Date(Date.parse(asOf) + 86400000).toISOString().slice(0, 10),
    );
  const interest = round(accrued) - paid;
  if (principal < 0n || interest < 0n) throw new LedgerError('INVALID_HISTORY');
  return {
    principalPaise: String(principal),
    interestPaise: String(interest),
    totalDuePaise: String(principal + interest),
  };
}

export function allocate(due: ReturnType<typeof position>, amount: bigint) {
  if (amount <= 0n) throw new LedgerError('INVALID_AMOUNT', 400);
  if (amount > BigInt(due.totalDuePaise)) throw new LedgerError('OVERPAYMENT');
  const unpaid = BigInt(due.interestPaise);
  const interest = amount < unpaid ? amount : unpaid;
  return { interestPaise: String(interest), principalPaise: String(amount - interest) };
}
