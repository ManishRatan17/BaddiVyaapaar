import type { FastifyInstance } from 'fastify';
import pg from 'pg';

export function databaseConfig(raw: string | undefined): pg.PoolConfig {
  const connectionString = raw?.trim();
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const url = URL.parse(connectionString);
  if (!url?.hostname || !['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error('Invalid PostgreSQL DATABASE_URL');
  }
  return {
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    statement_timeout: 10000,
    query_timeout: 12000,
    idle_in_transaction_session_timeout: 15000,
    keepAlive: true,
  };
}

// One lazy pool per server. Missing configuration must never select pg's local defaults.
export function createDatabasePool(app: FastifyInstance, url = process.env.DATABASE_URL) {
  if (!url?.trim()) return undefined;
  const pool = new pg.Pool(databaseConfig(url));
  pool.on('error', () => app.log.error('Idle PostgreSQL connection failed'));
  app.addHook('onClose', async () => pool.end());
  return pool;
}

export function registerDatabaseHealth(app: FastifyInstance, pool: pg.Pool | undefined) {
  app.get('/health/db', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (pool) {
      try {
        const probe = { text: 'SELECT 1', query_timeout: 5000 };
        await pool.query(probe);
        return { ok: true };
      } catch {
        app.log.warn('PostgreSQL health check failed');
      }
    }
    return reply.code(503).send({ ok: false });
  });
}
