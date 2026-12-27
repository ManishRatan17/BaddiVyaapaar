import Fastify from 'fastify';

import { syncPushBodySchema } from './schemas/sync.js';
import { InMemorySyncStore, SyncService } from './services/syncService.js';

const PORT = Number(process.env.PORT ?? 4000);
const SYNC_API_TOKEN = process.env.SYNC_API_TOKEN;
const DEFAULT_OWNER_ID = process.env.DEFAULT_OWNER_ID ?? 'owner-local-1';

const app = Fastify({ logger: true });
const syncService = new SyncService(new InMemorySyncStore());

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

app.post('/sync/push', async (request, reply) => {
  const ownerId = requireAuth(request.headers.authorization);
  if (!ownerId) {
    return reply.code(401).send({ error: 'Unauthorized' });
  }

  const parsed = syncPushBodySchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({
      error: 'Invalid sync payload',
      issues: parsed.error.issues,
    });
  }

  const result = await syncService.push(ownerId, parsed.data.operations);
  return reply.code(200).send(result);
});

app.get<{ Querystring: { since?: string } }>('/sync/pull', async (request, reply) => {
  const ownerId = requireAuth(request.headers.authorization);
  if (!ownerId) {
    return reply.code(401).send({ error: 'Unauthorized' });
  }

  const sinceUtc = request.query.since ?? null;
  const result = await syncService.pull(ownerId, sinceUtc);
  return reply.code(200).send(result);
});

app.listen({ port: PORT, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
