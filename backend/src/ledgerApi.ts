import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { z, ZodError } from 'zod';
import { LedgerError } from './services/interest.ts';
import { write, type Write } from './services/financial.ts';
import { read, listQuery, id, type Resource } from './services/reads.ts';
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
      if (committing || discard || (error instanceof Error && error.message === 'Query read timeout')) {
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
      api.get('/changes', (req) => run(req, (db, owner, today) => changes(db, owner, req.query, today)));
      api.get('/freshness', (req) => run(req, (db, owner, today) => freshness(db, owner, today)));
      api.get('/reports/accounts', (req) =>
        run(req, async (db, owner, today) => {
          const { snapshot } = z.object({ snapshot: id.optional() }).strict().parse(req.query);
          if (snapshot && snapshot !== (await freshness(db, owner, today)).snapshot)
            throw new LedgerError('SNAPSHOT_CHANGED');
          return reconcile(db, owner);
        }),
      );
      for (const resource of ['people', 'accounts', 'loans', 'transactions', 'reports'] as Resource[]) {
        api.get('/' + resource, (req) =>
          run(req, (db, owner, today) => read(db, owner, resource, listQuery.parse(req.query), today)),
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
    },
    { prefix: '/api/v1' },
  );
}
