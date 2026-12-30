import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { createDatabasePool, databaseConfig, registerDatabaseHealth } from '../db/pool.ts';

test('accepts both PostgreSQL URL schemes and preserves connection options', () => {
  for (const scheme of ['postgres', 'postgresql']) {
    const url = scheme + '://user:p%40ss@localhost:5432/db?sslmode=require';
    const config = databaseConfig(' ' + url + ' ');
    assert.equal(config.connectionString, url);
    assert.equal(config.max, 10);
    assert.equal(config.connectionTimeoutMillis, 5000);
  }
});

test('rejects missing or malformed URLs without exposing credentials', () => {
  for (const value of [undefined, '', '   ', 'invalid', 'postgres:///db', 'https://secret@host']) {
    assert.throws(() => databaseConfig(value), { message: /^(DATABASE_URL is required|Invalid PostgreSQL DATABASE_URL)$/ });
  }
});

for (const url of ['', 'postgres://user:secret@127.0.0.1:1/db']) {
  test('503 for ' + (url ? 'unreachable database' : 'missing configuration'), async (t) => {
    const app = Fastify();
    t.after(() => app.close());
    registerDatabaseHealth(app, createDatabasePool(app, url));
    const response = await app.inject('/health/db');
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { ok: false });
  });
}

test('live database probe reuses a connection and closes with Fastify',
  { skip: !process.env.DATABASE_URL }, async (t) => {
    const app = Fastify();
    t.after(() => app.close());
    const pool = createDatabasePool(app);
    assert.ok(pool);
    registerDatabaseHealth(app, pool);
    let connections = 0;
    pool.on('connect', () => connections++);
    for (let i = 0; i < 2; i++) {
      const response = await app.inject('/health/db');
      assert.equal(response.statusCode, 200);
      assert.deepEqual(response.json(), { ok: true });
    }
    assert.equal(connections, 1);
    await app.close();
    assert.equal(pool.ended, true);
  });
