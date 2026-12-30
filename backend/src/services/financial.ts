import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { allocate, LedgerError } from './interest.ts';
import { balance, day, id, lockLoan } from './reads.ts';

const amount = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  .pipe(z.string().refine((v) => BigInt(v) <= 9223372036854775807n));
const text = z.string().trim().max(2000).optional();
const payment = z
  .object({
    accountId: id,
    effectiveDate: day,
    amountPaise: amount,
    referenceNo: id.optional(),
    note: text,
  })
  .strict();
const inputs = {
  people: z.object({ name: id, phone: text, address: text, notes: text }).strict(),
  accounts: z
    .object({
      name: id,
      accountType: z.enum(['CASH', 'BANK', 'UPI']),
      openingBalancePaise: z
        .string()
        .regex(/^-?(0|[1-9][0-9]{0,18})$/)
        .default('0'),
    })
    .strict(),
  loans: payment.extend({
    personId: id,
    direction: z.enum(['LENT', 'BORROWED']),
    monthlyRatePpm: z.string().regex(/^(0|[1-9][0-9]{0,17})$/),
    maturityDate: day.nullish(),
  }),
  repayments: payment.extend({
    paymentId: id,
    expectedVersion: z.union([amount, z.number().int().positive().safe().transform(String)]),
  }),
};
export type Write = keyof typeof inputs;
const digest = (data: string) => createHash('sha256').update(data).digest('hex');

export async function write(
  db: PoolClient,
  owner: string,
  action: Write,
  raw: unknown,
  key: string,
  today: string,
  loanId?: string,
) {
  const input = inputs[action].parse(raw);
  const fingerprint = digest(JSON.stringify([action, loanId, input]));
  const receipt = 'api:' + digest(key);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify([owner, key])]);
  const prior = (
    await db.query('SELECT metadata_json FROM audit_events WHERE owner_id=$1 AND id=$2', [
      owner,
      receipt,
    ])
  ).rows[0]?.metadata_json;
  if (prior) {
    if (prior.fingerprint !== fingerprint) throw new LedgerError('IDEMPOTENCY_CONFLICT');
    return prior.result;
  }
  const entity = randomUUID();
  let result: Record<string, unknown> = { id: entity, version: '1' };
  if ('accountType' in input) {
    await db.query(
      `INSERT INTO accounts(owner_id,id,name,account_type,opening_balance_paise)
      VALUES ($1,$2,$3,$4,$5)`,
      [owner, entity, input.name, input.accountType, input.openingBalancePaise],
    );
  } else if ('name' in input) {
    await db.query(
      `INSERT INTO people(owner_id,id,name,phone,address,notes,updated_at_utc)
      VALUES ($1,$2,$3,$4,$5,$6,now())`,
      [owner, entity, input.name, input.phone, input.address, input.notes],
    );
  } else {
    if (input.effectiveDate > today) throw new LedgerError('FUTURE_DATE', 400);
    const account = (
      await db.query(
        `SELECT account_type FROM accounts WHERE owner_id=$1 AND id=$2
      AND deleted_at_utc IS NULL AND NOT archived FOR SHARE`,
        [owner, input.accountId],
      )
    ).rows[0];
    if (!account || account.account_type === 'WALLET') throw new LedgerError('INVALID_ACCOUNT', 400);
    const opening = 'personId' in input;
    const event = opening ? randomUUID() : input.paymentId;
    const target = opening ? entity : loanId!;
    const amount = BigInt(input.amountPaise);
    let split = { principalPaise: input.amountPaise, interestPaise: '0' };
    if (opening) {
      if (input.maturityDate && input.maturityDate < input.effectiveDate)
        throw new LedgerError('INVALID_MATURITY', 400);
      const person = await db.query(
        `SELECT id FROM people WHERE owner_id=$1 AND id=$2
        AND deleted_at_utc IS NULL AND NOT archived FOR SHARE`,
        [owner, input.personId],
      );
      if (!person.rowCount) throw new LedgerError('INVALID_PERSON', 400);
      await db.query(
        `INSERT INTO loans(owner_id,id,person_id,direction,agreed_principal_paise,
        interest_method,day_count_convention,start_date,maturity_date,updated_at_utc,notes,calendar_month_proration)
        VALUES($1,$2,$3,$4,$5,'REDUCING_SIMPLE','ACTUAL_ACTUAL',$6,$7,now(),$8,true)`,
        [
          owner,
          target,
          input.personId,
          input.direction,
          input.amountPaise,
          input.effectiveDate,
          input.maturityDate,
          input.note,
        ],
      );
      await db.query(
        `INSERT INTO loan_rate_periods(owner_id,id,loan_id,effective_from,rate_ppm,rate_period,created_at_utc)
        VALUES($1,$2,$3,$4,$5,'MONTHLY',now())`,
        [owner, randomUUID(), target, input.effectiveDate, input.monthlyRatePpm],
      );
    } else {
      const loan = await lockLoan(db, owner, target);
      if (String(input.expectedVersion) !== loan.version) throw new LedgerError('VERSION_CONFLICT');
      if (loan.status !== 'ACTIVE') throw new LedgerError('LOAN_CLOSED');
      if (
        input.effectiveDate < loan.start_date ||
        loan.movements.some((e: { date: string }) => e.date > input.effectiveDate)
      )
        throw new LedgerError('BACKDATED_PAYMENT');
      const due = balance(loan, input.effectiveDate);
      split = allocate(due, amount);
      const status = amount === BigInt(due.totalDuePaise) ? 'SETTLED' : 'ACTIVE';
      const updated = await db.query(
        `UPDATE loans SET version=version+1,updated_at_utc=now(),status=$3
        WHERE owner_id=$1 AND id=$2 RETURNING version`,
        [owner, target, status],
      );
      result = { id: event, loanId: target, version: updated.rows[0].version, status, ...split };
    }
    if (input.referenceNo) {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,1))', [
        JSON.stringify([owner, input.accountId, input.referenceNo]),
      ]);
      const used = await db.query(
        `SELECT FROM transactions t JOIN transaction_allocations a
        ON a.owner_id=t.owner_id AND a.transaction_id=t.id
        WHERE t.owner_id=$1 AND a.account_id=$2 AND t.reference_no=$3 LIMIT 1`,
        [owner, input.accountId, input.referenceNo],
      );
      if (used.rowCount) throw new LedgerError('DUPLICATE_REFERENCE');
    }
    await db.query(
      `INSERT INTO transactions(owner_id,id,idempotency_key,event_type,effective_date,
      recorded_at_utc,total_amount_paise,payment_method,reference_no,note,source_device)
      VALUES($1,$2,$3,$4,$5,clock_timestamp(),$6,$7,$8,$9,'api')`,
      [
        owner,
        event,
        key,
        opening ? 'DISBURSEMENT' : 'REPAYMENT',
        input.effectiveDate,
        input.amountPaise,
        account.account_type,
        input.referenceNo,
        input.note,
      ],
    );
    for (const [component, value] of [
      ['PRINCIPAL', split.principalPaise],
      ['INTEREST', split.interestPaise],
    ]) {
      if (value === '0') continue;
      await db.query(
        `INSERT INTO transaction_allocations(owner_id,id,transaction_id,loan_id,account_id,component,amount_paise)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [owner, randomUUID(), event, target, input.accountId, component, value],
      );
    }
    result.transactionId = event;
  }
  await db.query(
    `INSERT INTO audit_events(owner_id,id,actor,action,entity_type,entity_id,metadata_json)
    VALUES($1,$2,$1,'CREATE',$3,$4,$5)`,
    [owner, receipt, action, result.id, { fingerprint, result }],
  );
  return result;
}
