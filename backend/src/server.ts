import Fastify from 'fastify';

import { createDatabasePool, registerDatabaseHealth } from './db/pool.ts';
import { registerLedger } from './ledgerApi.ts';
import { registerAuth, signingKey } from './auth.ts';

const PORT = Number(process.env.PORT ?? 4000);
const app = Fastify({ logger: { redact: ['req.headers.authorization', 'req.body', 'res.body'] } });
const pool = createDatabasePool(app);
if (!pool) throw new Error('DATABASE_URL required');
registerDatabaseHealth(app, pool);
const authenticate = registerAuth(app, pool, signingKey(process.env.JWT_SECRET));
registerLedger(app, pool, authenticate);

app.get('/health', async () => ({
  ok: true,
  service: 'baddiyaapaar-backend',
  timeUtc: new Date().toISOString(),
}));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    app.close().catch(() => {
      app.log.error('Server shutdown failed');
      process.exitCode = 1;
    });
  });
}

async function start() {
  const role = (
    await pool!.query(`SELECT rolsuper,rolbypassrls,
    pg_has_role(current_user,(SELECT relowner FROM pg_class WHERE oid='public.loans'::regclass),'USAGE') AS owns
    FROM pg_roles WHERE rolname=current_user`)
  ).rows[0];
  if (role.rolsuper || role.rolbypassrls || role.owns)
    throw new Error('Use a restricted application role');
  await pool!.query('SELECT id FROM auth_sessions LIMIT 0');
  await app.listen({ port: PORT, host: process.env.HOST ?? '0.0.0.0' });
}
start().catch((err) => {
  app.log.error(err);
  process.exit(1);
});
