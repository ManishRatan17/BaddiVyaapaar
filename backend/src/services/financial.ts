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
    accountId: id.optional(),
    paymentMethod: z.enum(['CASH', 'BANK', 'UPI', 'CHEQUE']).optional(),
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
    monthlyRatePpm: z
      .string()
      .regex(/^(0|[1-9][0-9]{0,17})$/)
      .optional(),
    ratePpm: z
      .string()
      .regex(/^(0|[1-9][0-9]{0,6})$/)
      .refine((v) => BigInt(v) <= 1000000n)
      .optional(),
    ratePeriod: z.enum(['MONTHLY', 'ANNUAL']).optional(),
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
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
    JSON.stringify([owner, key]),
  ]);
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
    // Existing receipts remain replayable. Never credit a second opening balance.
    throw new LedgerError('ACCOUNTS_AUTOMATIC', 410);
  } else if ('name' in input) {
    await db.query(
      `INSERT INTO people(owner_id,id,name,phone,address,notes,updated_at_utc)
      VALUES ($1,$2,$3,$4,$5,$6,now())`,
      [owner, entity, input.name, input.phone, input.address, input.notes],
    );
  } else {
    if (input.effectiveDate > today) throw new LedgerError('FUTURE_DATE', 400);
    const type = input.paymentMethod === 'CHEQUE' ? 'BANK' : input.paymentMethod;
    if (!type && !input.accountId) throw new LedgerError('PAYMENT_METHOD_REQUIRED', 400);
    const account = (
      await db.query(
        `SELECT id,account_type FROM accounts WHERE owner_id=$1
      AND (CASE WHEN $2::text IS NULL THEN payment_default AND account_type=$3 ELSE id=$2 END)
      AND deleted_at_utc IS NULL AND NOT archived FOR SHARE`,
        [owner, input.accountId, type],
      )
    ).rows[0];
    if (!account || account.account_type === 'WALLET')
      throw new LedgerError('INVALID_ACCOUNT', 400);
    if (type && type !== account.account_type)
      throw new LedgerError('PAYMENT_ACCOUNT_MISMATCH', 400);
    const method = input.paymentMethod ?? account.account_type;
    const opening = 'personId' in input;
    const event = opening ? randomUUID() : input.paymentId;
    const target = opening ? entity : loanId!;
    const amount = BigInt(input.amountPaise);
    let split = { principalPaise: input.amountPaise, interestPaise: '0' };
    if (opening) {
      if (
        input.monthlyRatePpm !== undefined
          ? input.ratePpm !== undefined || input.ratePeriod !== undefined
          : input.ratePpm === undefined || input.ratePeriod === undefined
      )
        throw new LedgerError('INVALID_RATE', 400);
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
        VALUES($1,$2,$3,$4,$5,$6,now())`,
        [
          owner,
          randomUUID(),
          target,
          input.effectiveDate,
          input.monthlyRatePpm ?? input.ratePpm,
          input.ratePeriod ?? 'MONTHLY',
        ],
      );
    } else {
      const loan = await lockLoan(db, owner, target);
      const { due, split: allocation } = paymentQuote(loan, input, today);
      split = allocation;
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
        JSON.stringify([owner, account.account_type, input.referenceNo.trim().toLowerCase()]),
      ]);
      // REM-05: Canonical backend reference check — case-insensitive, trimmed, excluding reversed events.
      const used = await db.query(
        `SELECT FROM transactions t JOIN transaction_allocations a
        ON a.owner_id=t.owner_id AND a.transaction_id=t.id
        LEFT JOIN accounts ac ON ac.owner_id=a.owner_id AND ac.id=a.account_id
        WHERE t.owner_id=$1
        AND coalesce(ac.account_type,CASE WHEN t.payment_method='CHEQUE' THEN 'BANK' ELSE t.payment_method END)=$2
        AND lower(btrim(t.reference_no)) = lower(btrim($3))
        AND t.event_type <> 'REVERSAL'
        AND NOT EXISTS (
          SELECT 1 FROM transactions r
          WHERE r.owner_id = t.owner_id AND r.reverses_event_id = t.id
        )
        LIMIT 1`,
        [owner, account.account_type, input.referenceNo],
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
        method,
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
        [owner, randomUUID(), event, target, account.id, component, value],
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

export const previewBody = inputs.repayments.pick({
  expectedVersion: true,
  effectiveDate: true,
  amountPaise: true,
});
export function paymentQuote(
  loan: import('pg').QueryResultRow,
  input: z.infer<typeof previewBody>,
  today: string,
) {
  if (input.effectiveDate > today) throw new LedgerError('FUTURE_DATE', 400);
  const amount = BigInt(input.amountPaise);
  if (String(input.expectedVersion) !== loan.version) throw new LedgerError('VERSION_CONFLICT');
  if (loan.status !== 'ACTIVE') throw new LedgerError('LOAN_CLOSED');
  if (
    input.effectiveDate < loan.start_date ||
    loan.movements.some((e: { date: string }) => e.date > input.effectiveDate)
  )
    throw new LedgerError('BACKDATED_PAYMENT');
  const due = balance(loan, input.effectiveDate);
  const split = allocate(due, amount);

  return { due, split };
}
