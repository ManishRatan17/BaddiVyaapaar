import Fastify from 'fastify';

import { createDatabasePool, registerDatabaseHealth } from './db/pool.ts';
import { registerLedger } from './ledgerApi.ts';
import { developmentIdentity } from './devIdentity.ts';

const PORT = Number(process.env.PORT ?? 4000);
const SYNC_API_TOKEN = process.env.SYNC_API_TOKEN;
const DEFAULT_OWNER_ID = process.env.DEFAULT_OWNER_ID ?? 'owner-local-1';

const app = Fastify({ logger: true });
const pool = createDatabasePool(app);
registerDatabaseHealth(app, pool);
const devIdentity = developmentIdentity(process.env);
if (devIdentity) app.log.warn('Development test identities enabled');
registerLedger(app, pool, devIdentity ?? requireAuth);

function requireAuth(authHeader?: string): string | null {
  if (!SYNC_API_TOKEN) {
    // Reject sync calls if server secret isn't configured.
    return null;
  }
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice('Bearer '.length).trim();
  return token === SYNC_API_TOKEN ? DEFAULT_OWNER_ID : null;
}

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

app.listen({ port: PORT, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
