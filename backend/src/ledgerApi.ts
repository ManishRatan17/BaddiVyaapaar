import { portfolio } from './services/portfolio.ts';
import { loans } from './services/reads.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z, ZodError } from 'zod';
import { LedgerError } from './services/interest.ts';
import { paymentQuote, previewBody, write, type Write } from './services/financial.ts';
import { balance, read, listQuery, id, day, lockLoan, type Resource } from './services/reads.ts';
import { changes, freshness } from './services/changes.ts';
import { reconcile } from './services/reconciliation.ts';

export function registerLedger(
  app: FastifyInstance,
  pool: Pool | undefined,
  authenticate: (header?: string) => string | null | Promise<{ owner: string; sid: string } | null>,
) {
  type Work = (client: PoolClient, owner: string, today: string) => Promise<unknown>;
  async function run(req: FastifyRequest, work: Work) {
    const identity = await authenticate(req.headers.authorization);
    if (!identity) throw new LedgerError('UNAUTHORIZED', 401);
    const owner = typeof identity === 'string' ? identity : identity.owner;
    if (!pool) throw new LedgerError('DATABASE_UNAVAILABLE', 503);
    const db = await pool.connect();
    let discard = false;
    let committing = false;
    const disconnected = () => {
      discard = true;
    };
    db.on('error', disconnected);
    try {
      await db.query(
        req.method === 'POST' ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
      );
      await db.query(
        `SELECT set_config('app.current_owner_id',$1,true),
        set_config('lock_timeout','2s',true), set_config('synchronous_commit','on',true)`,
        [owner],
      );
      const user = await db.query(
        `SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS today
        FROM users WHERE id=$1 AND deleted_at_utc IS NULL`,
        [owner],
      );
      if (!user.rowCount) throw new LedgerError('UNAUTHORIZED', 401);
      if (typeof identity !== 'string') {
        const active = await db.query(
          `SELECT 1 FROM auth_sessions WHERE id=$1 AND owner_id=$2
          AND revoked_at IS NULL AND expires_at>now()`,
          [identity.sid, owner],
        );
        if (!active.rowCount) throw new LedgerError('UNAUTHORIZED', 401);
      }
      const result = await work(db, owner, user.rows[0].today);
      committing = true;
      await db.query('COMMIT');
      return result;
    } catch (error) {
      // A lost COMMIT acknowledgement is ambiguous. Never run a second
      // payment automatically or put a possibly desynchronized socket back.
      if (
        committing ||
        discard ||
        (error instanceof Error && error.message === 'Query read timeout')
      ) {
        discard = true;
        throw new LedgerError('DATABASE_UNAVAILABLE', 503);
      }
      try {
        await db.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw error;
    } finally {
      db.off('error', disconnected);
      db.release(discard);
    }
  }
  app.register(
    async (api) => {
      api.setErrorHandler((err, req, reply) => {
        const code = (err as { code?: string }).code;
        let failure: LedgerError;
        if (err instanceof LedgerError) failure = err;
        else if (err instanceof ZodError || code === '22003' || code?.startsWith('FST_ERR_CTP'))
          failure = new LedgerError('INVALID_REQUEST', 400);
        else if (code === '23505') failure = new LedgerError('DUPLICATE_EVENT');
        else {
          req.log.error({ code }, 'Database request failed');
          failure = new LedgerError('DATABASE_UNAVAILABLE', 503);
        }
        if (failure.status === 503) reply.header('Retry-After', '2');
        reply.code(failure.status).send({
          error: { code: failure.message, requestId: req.id, retryable: failure.status === 503 },
        });
      });
      api.addHook('onRequest', async (_req, reply) => {
        reply.header('Cache-Control', 'no-store');
      });
      api.get('/submission', (req) =>
        run(req, async (db, owner) => {
          const key = id.parse(req.headers['idempotency-key']);
          const receipt = 'api:' + createHash('sha256').update(key).digest('hex');
          const result = await db.query(
            'SELECT metadata_json FROM audit_events WHERE owner_id=$1 AND id=$2',
            [owner, receipt],
          );
          return { result: result.rows[0]?.metadata_json?.result ?? null };
        }),
      );
      api.get('/portfolio', (req) =>
        run(req, async (db, owner, today) => {
          const { snapshot, since } = z
            .object({ snapshot: id, since: id.optional() })
            .strict()
            .parse(req.query);
          if (snapshot !== (await freshness(db, owner, today)).snapshot)
            throw new LedgerError('SNAPSHOT_CHANGED');
          const rows = await db.query(loans + ' AND l.start_date<=$2', [owner, today]);
          const view = portfolio(rows.rows, today);
          let base: string | undefined;
          if (since?.startsWith(today + '.')) {
            const feed = await changes(db, owner, { cursor: since.slice(11) }, today);
            if (!feed.hasMore && feed.items.every((item) => item.operation === 'upsert')) {
              const affected = new Set<string>();
              for (const item of feed.items) {
                if (item.resource === 'loans') affected.add(item.entityId);
                if (item.payload.loan_id) affected.add(item.payload.loan_id);
              }
              const persons = new Set(
                rows.rows.filter((r) => affected.has(r.id)).map((r) => r.person_id),
              );
              for (const id of Object.keys(view.positions))
                if (!affected.has(id)) delete view.positions[id];
              for (const id of Object.keys(view.people))
                if (!persons.has(id)) delete view.people[id];
              for (const entries of Object.values(view.activity) as Record<string, unknown>[]) {
                for (const id of Object.keys(entries)) if (!affected.has(id)) delete entries[id];
              }
              base = since;
            }
          }
          return { snapshot, base, ...view, accounts: await reconcile(db, owner) };
        }),
      );
      api.get('/changes', (req) =>
        run(req, (db, owner, today) => changes(db, owner, req.query, today)),
      );
      api.get('/freshness', (req) => run(req, (db, owner, today) => freshness(db, owner, today)));
      api.get('/reports/accounts', (req) =>
        run(req, async (db, owner, today) => {
          const { snapshot } = z.object({ snapshot: id.optional() }).strict().parse(req.query);
          if (snapshot && snapshot !== (await freshness(db, owner, today)).snapshot)
            throw new LedgerError('SNAPSHOT_CHANGED');
          return reconcile(db, owner);
        }),
      );
      for (const resource of [
        'people',
        'accounts',
        'loans',
        'transactions',
        'reports',
      ] as Resource[]) {
        api.get('/' + resource, (req) =>
          run(req, (db, owner, today) =>
            read(db, owner, resource, listQuery.parse(req.query), today),
          ),
        );
        if (resource !== 'reports')
          api.get<{ Params: { id: string } }>('/' + resource + '/:id', (req) =>
            run(req, (db, owner, today) =>
              read(db, owner, resource, listQuery.parse(req.query), today, id.parse(req.params.id)),
            ),
          );
      }
      for (const action of ['people', 'accounts', 'loans', 'repayments'] as Write[]) {
        const path = action === 'repayments' ? '/loans/:id/repayments' : '/' + action;
        api.post<{ Params: { id?: string } }>(path, async (req, reply) => {
          const result = await run(req, (db, owner, today) =>
            write(
              db,
              owner,
              action,
              req.body,
              id.parse(req.headers['idempotency-key']),
              today,
              req.params.id,
            ),
          );
          return reply.code(201).send(result);
        });
      }
      api.post<{ Params: { id: string } }>('/loans/:id/repayments/preview', (req) =>
        run(req, async (db, owner, today) => {
          const input = previewBody.parse(req.body);
          const loan = await lockLoan(db, owner, id.parse(req.params.id));
          const { due, split } = paymentQuote(loan, input, today);
          return {
            ...split,
            version: loan.version,
            remainingPaise: String(BigInt(due.totalDuePaise) - BigInt(input.amountPaise)),
          };
        }),
      );
      const MAX_RATE_PPM = 1_000_000n;
      const ratePeriodBody = z
        .object({
          expectedVersion: previewBody.shape.expectedVersion,
          effectiveFrom: day,
          ratePpm: z
            .string()
            .regex(/^(0|[1-9][0-9]{0,17})$/)
            .refine((v) => BigInt(v) <= MAX_RATE_PPM, 'INVALID_RATE'),
          ratePeriod: z.enum(['MONTHLY', 'ANNUAL']),
          reason: z.string().trim().max(2000).optional(),
        })
        .strict();
      api.post<{ Params: { id: string } }>('/loans/:id/rate-periods', async (req, reply) => {
        const result = await run(req, async (db, owner, today) => {
          const loanId = id.parse(req.params.id);
          const key = id.parse(req.headers['idempotency-key']);
          const input = ratePeriodBody.parse(req.body);
          const fingerprint = createHash('sha256')
            .update(JSON.stringify(['rate-periods', loanId, input]))
            .digest('hex');
          const receipt = 'api:' + createHash('sha256').update(key).digest('hex');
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
          const loan = await lockLoan(db, owner, loanId);
          if (loan.version !== input.expectedVersion) throw new LedgerError('VERSION_CONFLICT');
          if (loan.status !== 'ACTIVE') throw new LedgerError('LOAN_CLOSED');
          if (input.effectiveFrom < loan.start_date) {
            throw new LedgerError('INVALID_RATE_DATE', 400);
          }
          const existingRates: Array<{ date: string; ppm: string; period: string }> = Array.isArray(
            loan.rates,
          )
            ? loan.rates
            : [];
          if (existingRates.some((r) => r.date === input.effectiveFrom)) {
            throw new LedgerError('DUPLICATE_RATE_PERIOD', 409);
          }
          const movements: Array<{
            date: string;
            kind: string;
            component: string;
            amount: string;
          }> = Array.isArray(loan.movements) ? loan.movements : [];
          const hasPaymentAfter = movements.some(
            (m) =>
              ['REPAYMENT', 'WAIVER', 'WRITE_OFF'].includes(m.kind) && m.date > input.effectiveFrom,
          );
          if (hasPaymentAfter) {
            throw new LedgerError('BACKDATED_RATE_CHANGE', 409);
          }
          const simulatedRates = [
            ...existingRates,
            { date: input.effectiveFrom, ppm: input.ratePpm, period: input.ratePeriod },
          ];
          const checkDates = new Set<string>([today, input.effectiveFrom]);
          for (const m of movements) {
            if (m.date >= input.effectiveFrom) checkDates.add(m.date);
          }
          try {
            for (const checkDate of Array.from(checkDates).sort()) {
              balance({ ...loan, rates: simulatedRates }, checkDate);
            }
          } catch (err) {
            if (err instanceof LedgerError && err.message === 'INVALID_HISTORY') {
              throw new LedgerError('RATE_CHANGE_INVALIDATES_HISTORY', 409);
            }
            throw err;
          }
          const ratePeriodId = randomUUID();
          await db.query(
            `INSERT INTO loan_rate_periods(owner_id,id,loan_id,effective_from,rate_ppm,rate_period,reason,created_at_utc)
             VALUES($1,$2,$3,$4,$5,$6,$7,now())`,
            [
              owner,
              ratePeriodId,
              loanId,
              input.effectiveFrom,
              input.ratePpm,
              input.ratePeriod,
              input.reason ?? null,
            ],
          );
          const updated = await db.query(
            `UPDATE loans SET version=version+1, updated_at_utc=now()
             WHERE owner_id=$1 AND id=$2 RETURNING version`,
            [owner, loanId],
          );
          const payload = {
            id: ratePeriodId,
            loanId,
            version: String(updated.rows[0].version),
            effectiveFrom: input.effectiveFrom,
            ratePpm: input.ratePpm,
            ratePeriod: input.ratePeriod,
          };
          await db.query(
            `INSERT INTO audit_events(owner_id,id,actor,action,entity_type,entity_id,metadata_json)
             VALUES($1,$2,$1,'CREATE','rate_period',$3,$4)`,
            [owner, receipt, ratePeriodId, { fingerprint, result: payload }],
          );
          return payload;
        });
        return reply.code(201).send(result);
      });
    },
    { prefix: '/api/v1' },
  );
}
