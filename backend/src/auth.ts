import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { SignJWT, jwtVerify } from 'jose';
import type { Pool, PoolClient } from 'pg';
import { z } from 'zod';
import { LedgerError } from './services/interest.ts';

const credentials = z
  .object({
    email: z.string().trim().email().max(254).toLowerCase(),
    password: z.string().min(12).max(256),
  })
  .strict();
const refresh = z.object({ refreshToken: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const issuer = 'baddivyaapaar',
  audience = 'ledger-api';
const dummy = randomBytes(16).toString('hex');
let hashing = 0;

async function derive(password: string, salt: string) {
  if (hashing >= 2) throw new LedgerError('BUSY', 503);
  hashing++;
  try {
    return await new Promise<Buffer>((resolve, reject) =>
      scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 * 1024 }, (e, key) =>
        e ? reject(e) : resolve(key),
      ),
    );
  } finally {
    hashing--;
  }
}

async function transaction<T>(pool: Pool, work: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect();
  let failed = false;
  const broken = () => {
    failed = true;
  };
  db.on('error', broken);
  try {
    await db.query("BEGIN; SET LOCAL lock_timeout='2s'; SET LOCAL synchronous_commit=on");
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (e) {
    try {
      await db.query('ROLLBACK');
    } catch {
      failed = true;
    }
    throw e;
  } finally {
    db.off('error', broken);
    db.release(failed);
  }
}

export function signingKey(raw?: string) {
  if (!raw || !/^[a-f0-9]{64}$/.test(raw))
    throw new Error('JWT_SECRET must contain 32 random bytes as lowercase hex');
  return Buffer.from(raw, 'hex');
}

export function registerAuth(app: FastifyInstance, pool: Pool, key: Buffer) {
  async function issue(db: PoolClient, user: { id: string; email: string }, sid: string) {
    const refreshToken = randomBytes(32).toString('hex');
    await db.query('INSERT INTO refresh_tokens(digest,session_id) VALUES ($1,$2)', [
      digest(refreshToken),
      sid,
    ]);
    const exp = Math.floor(Date.now() / 1000) + 900;
    const accessToken = await new SignJWT({ sid })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(key);
    return {
      user: { id: user.id, email: user.email },
      accessToken,
      refreshToken,
      expiresAtUtc: new Date(exp * 1000).toISOString(),
    };
  }

  app.register(
    async (api) => {
      await api.register(rateLimit, { max: 20, timeWindow: '1 minute' });
      api.addHook('onRequest', async (_req, reply) => {
        reply.header('Cache-Control', 'no-store');
      });
      api.setErrorHandler((error, req, reply) => {
        const err = error as { code?: string; statusCode?: number };
        const failure =
          error instanceof LedgerError
            ? error
            : err.statusCode === 429
              ? new LedgerError('RATE_LIMITED', 429)
              : err.code === '23505'
                ? new LedgerError('EMAIL_IN_USE', 409)
                : error instanceof z.ZodError || err.code?.startsWith('FST_ERR_CTP')
                  ? new LedgerError('INVALID_REQUEST', 400)
                  : new LedgerError('DATABASE_UNAVAILABLE', 503);
        if (failure.status === 503) req.log.error({ code: err.code }, 'Authentication unavailable');
        reply.code(failure.status).send({ error: { code: failure.message, requestId: req.id } });
      });
      for (const route of ['register', 'login']) {
        api.post('/' + route, { bodyLimit: 4096 }, async (req, reply) => {
          const { email, password } = credentials.parse(req.body);
          const existing =
            route === 'login'
              ? (
                  await pool.query(
                    'SELECT id,email,password_hash FROM users WHERE lower(btrim(email))=$1 AND deleted_at_utc IS NULL',
                    [email],
                  )
                ).rows[0]
              : null;
          const [scheme, salt, encoded] = (existing?.password_hash ?? '').split('$');
          const newSalt = route === 'register' ? randomBytes(16).toString('hex') : salt || dummy;
          const hash = await derive(password, newSalt);
          if (
            route === 'login' &&
            (scheme !== 'scrypt-v1' ||
              !/^[a-f0-9]{128}$/.test(encoded ?? '') ||
              !timingSafeEqual(hash, Buffer.from(encoded, 'hex')))
          )
            throw new LedgerError('INVALID_CREDENTIALS', 401);
          const result = await transaction(pool, async (db) => {
            const user = existing ?? { id: randomUUID(), email };
            if (route === 'register')
              await db.query('INSERT INTO users(id,email,password_hash) VALUES ($1,$2,$3)', [
                user.id,
                email,
                ['scrypt-v1', newSalt, hash.toString('hex')].join('$'),
              ]);
            const sid = randomUUID();
            await db.query('INSERT INTO auth_sessions(id,owner_id) VALUES ($1,$2)', [sid, user.id]);
            return issue(db, user, sid);
          });
          return reply.code(route === 'register' ? 201 : 200).send(result);
        });
      }
      for (const route of ['refresh', 'logout']) {
        api.post('/' + route, { bodyLimit: 4096 }, async (req, reply) => {
          const token = digest(refresh.parse(req.body).refreshToken);
          const result = await transaction(pool, async (db) => {
            const row = (
              await db.query(
                `SELECT s.id AS sid,u.id,u.email,t.consumed_at
            FROM refresh_tokens t JOIN auth_sessions s ON s.id=t.session_id JOIN users u ON u.id=s.owner_id
            WHERE t.digest=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.deleted_at_utc IS NULL
            FOR UPDATE OF s,t`,
                [token],
              )
            ).rows[0];
            if (!row) return null;
            if (row.consumed_at || route === 'logout') {
              await db.query('UPDATE auth_sessions SET revoked_at=now() WHERE id=$1', [row.sid]);
              return null;
            }
            await db.query('UPDATE refresh_tokens SET consumed_at=now() WHERE digest=$1', [token]);
            return issue(db, row, row.sid);
          });
          if (route === 'logout') return reply.code(204).send();
          // Commit family revocation before returning a replay rejection.
          if (!result) throw new LedgerError('INVALID_REFRESH', 401);
          return result;
        });
      }
    },
    { prefix: '/api/v1/auth' },
  );

  return async (header?: string) => {
    if (!header?.startsWith('Bearer ')) return null;
    try {
      const { payload } = await jwtVerify(header.slice(7), key, {
        algorithms: ['HS256'],
        issuer,
        audience,
        typ: 'JWT',
        requiredClaims: ['exp', 'iat', 'sid', 'sub'],
        maxTokenAge: '15m',
      });
      if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') return null;
      return { owner: payload.sub, sid: payload.sid };
    } catch {
      return null;
    }
  };
}
