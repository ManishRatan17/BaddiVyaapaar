import type { PoolClient } from 'pg';
import { z } from 'zod';
import { LedgerError, position } from './interest.ts';
import { freshness } from './changes.ts';

export const day = z
  .string()
  .date()
  .refine((v) => v >= '1000-01-01');
export const id = z.string().trim().min(1).max(160);
const direction = z.enum(['LENT', 'BORROWED']);
export const listQuery = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    offset: z.coerce.number().int().min(0).max(2147483647).default(0),
    personId: id.optional(),
    loanId: id.optional(),
    accountId: id.optional(),
    paymentMethod:z.enum(['CASH','BANK','UPI','CHEQUE']).optional(),
    direction: direction.optional(),
    from: day.optional(),
    to: day.optional(),
    asOf: day.optional(),
    search: id.optional(),
    snapshot: id.optional(),
  })
  .strict();

export const loans = `SELECT l.id,l.person_id,l.direction,l.status,l.agreed_principal_paise,
  l.interest_method,l.day_count_convention,l.include_start_date,l.calendar_month_proration,l.notes,l.version,
  l.start_date::text,l.maturity_date::text,
  coalesce((SELECT json_agg(json_build_object('date',r.effective_from,'ppm',r.rate_ppm::text,
    'period',r.rate_period) ORDER BY r.effective_from) FROM loan_rate_periods r
    WHERE r.owner_id=l.owner_id AND r.loan_id=l.id),'[]') rates,
  coalesce((SELECT json_agg(json_build_object('date',t.effective_date,'kind',t.event_type,
    'component',a.component,'amount',a.amount_paise::text) ORDER BY t.effective_date,t.recorded_at_utc)
    FROM transaction_allocations a JOIN v_active_transactions t
    ON t.owner_id=a.owner_id AND t.id=a.transaction_id
    WHERE a.owner_id=l.owner_id AND a.loan_id=l.id),'[]') movements
  FROM loans l WHERE l.owner_id=$1 AND l.deleted_at_utc IS NULL`;

export function balance(row: pgRow, date: string) {
  return position(row.start_date, row.rates, row.movements, date, {
    convention: row.calendar_month_proration ? 'CALENDAR_MONTH' : row.day_count_convention,
    flat: row.interest_method === 'FLAT_SIMPLE',
    includeStart: row.include_start_date,
  });
}
type pgRow = import('pg').QueryResultRow;

export async function lockLoan(db: PoolClient, owner: string, loanId: string) {
  const locked = await db.query('SELECT id FROM loans WHERE owner_id=$1 AND id=$2 FOR UPDATE', [
    owner,
    loanId,
  ]);
  if (!locked.rowCount) throw new LedgerError('NOT_FOUND', 404);
  // Separate statement sees allocations committed by a writer we waited for.
  const loan = (await db.query(loans + ' AND l.id=$2', [owner, loanId])).rows[0];
  if (!loan) throw new LedgerError('NOT_FOUND', 404);
  return loan;
}

const sources = {
  people: `SELECT l.id,l.name,l.phone,l.address,l.notes,l.version,l.archived FROM people l
    WHERE l.owner_id=$1 AND l.deleted_at_utc IS NULL`,
  accounts: `SELECT l.id,l.name,l.account_type,l.opening_balance_paise,l.version,l.archived,
    b.current_balance_paise FROM accounts l JOIN v_account_balances b
    ON b.owner_id=l.owner_id AND b.account_id=l.id WHERE l.owner_id=$1 AND l.deleted_at_utc IS NULL`,
  loans,
  transactions: `SELECT l.id,l.event_type,l.effective_date::text,l.recorded_at_utc,
    l.total_amount_paise,l.payment_method,l.reference_no,l.note,l.reverses_event_id,
    EXISTS(SELECT FROM transactions r WHERE r.owner_id=l.owner_id AND r.reverses_event_id=l.id) reversed,
    coalesce((SELECT json_agg(json_build_object('loanId',a.loan_id,'accountId',a.account_id,
      'component',a.component,'amountPaise',a.amount_paise::text) ORDER BY a.id)
      FROM transaction_allocations a WHERE a.owner_id=l.owner_id AND a.transaction_id=l.id),'[]') allocations
    FROM transactions l WHERE l.owner_id=$1`,
  reports: loans,
};
export type Resource = keyof typeof sources;

function present(row: pgRow, date: string) {
  const result = Object.fromEntries(
    Object.entries(row).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]),
  );
  if (row.movements) {
    delete result.movements;
    Object.assign(result, balance(row, date), { asOf: date });
  }
  return result;
}

export async function read(
  db: PoolClient,
  owner: string,
  resource: Resource,
  query: z.infer<typeof listQuery>,
  today: string,
  key?: string,
) {
  const { limit, offset, asOf, snapshot: expected, ...filters } = query;
  const { snapshot } = await freshness(db, owner, today);
  if (expected !== undefined && expected !== snapshot) throw new LedgerError('SNAPSHOT_CHANGED');
  const date = asOf ?? today;
  const isLoan = resource === 'loans' || resource === 'reports';
  if ((asOf && !isLoan) || (query.from && query.to && query.from > query.to))
    throw new LedgerError('INVALID_FILTER', 400);
  let sql = sources[resource];
  const args = [owner];
  const add = (condition: string, value: string) => {
    sql += ' AND ' + condition.replace('?', '$' + args.push(value));
  };
  if (key) add('l.id=?', key);
  if (isLoan) add('l.start_date<=?', date);
  for (const [name, value] of Object.entries(filters)) {
    if (isLoan && name === 'personId') add('l.person_id=?', value);
    else if (isLoan && name === 'direction') add('l.direction=?', value);
    else if (isLoan && name === 'loanId') add('l.id=?', value);
    else if (name === 'search' && ['people', 'accounts'].includes(resource))
      add('strpos(lower(l.name),lower(?))>0', value);
    else if (resource === 'transactions' && name === 'paymentMethod') add('l.payment_method=?', value);
    else if (resource === 'transactions' && name === 'from') add('l.effective_date>=?', value);
    else if (resource === 'transactions' && name === 'to') add('l.effective_date<=?', value);
    else if (resource === 'transactions' && (name === 'accountId' || name === 'loanId'))
      add(
        `EXISTS(SELECT FROM transaction_allocations a WHERE a.owner_id=l.owner_id
        AND a.transaction_id=l.id AND a.${name === 'loanId' ? 'loan_id' : 'account_id'}=?)`,
        value,
      );
    else throw new LedgerError('INVALID_FILTER', 400);
  }
  if (key) {
    const item = (await db.query(sql, args)).rows[0];
    if (!item) throw new LedgerError('NOT_FOUND', 404);
    return present(item, date);
  }
  const order =
    resource === 'transactions' ? 'l.effective_date DESC,l.recorded_at_utc DESC,l.id' : 'l.id';
  if (resource === 'reports') {
    const totals = {
      LENT: { principalPaise: '0', interestPaise: '0', totalDuePaise: '0' },
      BORROWED: { principalPaise: '0', interestPaise: '0', totalDuePaise: '0' },
    };
    // Scan all matching loans for totals without buffering all ledgers in Node.
    // Isolate per-loan calculation failures (BUG-03) so one corrupt loan never breaks the whole report.
    await db.query('DECLARE report_page NO SCROLL CURSOR FOR ' + sql + ' ORDER BY ' + order, args);
    let total = 0;
    const items = [];
    const invalidLoans: Array<{ loanId: string; code: string }> = [];
    for (;;) {
      const { rows } = await db.query('FETCH FORWARD 100 FROM report_page');
      for (const row of rows) {
        let item;
        try {
          item = present(row, date);
        } catch (err) {
          if (err instanceof LedgerError) {
            invalidLoans.push({ loanId: row.id, code: err.message });
            continue;
          }
          throw err;
        }
        const sum = totals[row.direction as keyof typeof totals];
        for (const k of Object.keys(sum) as (keyof typeof sum)[])
          sum[k] = String(BigInt(sum[k]) + BigInt(item[k]));
        if (total >= offset && total < offset + limit) items.push(item);
        total++;
      }
      if (rows.length < 100) break;
    }
    await db.query('CLOSE report_page');
    return {
      items,
      total,
      totals,
      asOf: date,
      limit,
      offset,
      snapshot,
      ...(invalidLoans.length > 0 ? { invalidLoans } : {}),
    };
  }
  const count = await db.query('SELECT count(*) AS count FROM (' + sql + ') filtered', args);
  const page = await db.query(sql + ` ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`, args);
  const invalidLoans: Array<{ loanId: string; code: string }> = [];
  const items = page.rows.map((r) => {
    try {
      return present(r, date);
    } catch (err) {
      if (isLoan && err instanceof LedgerError) {
        invalidLoans.push({ loanId: r.id, code: err.message });
        const base = Object.fromEntries(
          Object.entries(r).map(([k, v]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), v]),
        );
        delete base.movements;
        return {
          ...base,
          principalPaise: null,
          interestPaise: null,
          totalDuePaise: null,
          asOf: date,
          calculationError: err.message,
        };
      }
      throw err;
    }
  });
  return {
    items,
    total: Number(count.rows[0].count),
    snapshot,
    limit,
    offset,
    ...(invalidLoans.length > 0 ? { invalidLoans } : {}),
  };
}
