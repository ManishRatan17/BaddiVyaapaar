import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import pg from 'pg';
import { SignJWT, decodeJwt } from 'jose';
import { registerAuth } from '../auth.ts';
import { registerLedger } from '../ledgerApi.ts';

export async function testAuth(url: string) {
  const key = randomBytes(32);
  const make = () => {
    const app = Fastify();
    const pool = new pg.Pool({ connectionString: url });
    app.addHook('onClose', () => pool.end());
    registerLedger(app, pool, registerAuth(app, pool, key));
    return app;
  };
  let app = make();
  const credentials = { email: 'Alice@EXAMPLE.test', password: randomBytes(16).toString('hex') };
  const post = async (route: string, payload: object, status = 200) => {
    const res = await app.inject({ url: '/api/v1/auth/' + route, method: 'POST', payload });
    assert.equal(res.statusCode, status, route + ' ' + res.statusCode);
    return status === 204 ? null : res.json();
  };
  const people = async (token: string, status: number) => {
    const r = await app.inject({ url: '/api/v1/people', headers: { authorization: 'Bearer ' + token } });
    assert.equal(r.statusCode, status);
    return r.json();
  };
  try {
    const a = await post('register', credentials, 201);
    assert.equal(a.user.email, 'alice@example.test');
    await post('register', { ...credentials, email: a.user.email }, 409);
    await post('login', { ...credentials, password: 'incorrect-password' }, 401);
    const b = await post('register', { ...credentials, email: 'other@example.test' }, 201);
    const headers = { authorization: 'Bearer ' + a.accessToken, 'idempotency-key': 'private' };
    assert.equal(
      (
        await app.inject({
          url: '/api/v1/people',
          method: 'POST',
          headers,
          payload: { name: 'Private' },
        })
      ).statusCode,
      201,
    );
    assert.equal((await people(b.accessToken, 200)).total, 0);
    await people('invalid', 401);
    await people(a.accessToken + 'x', 401);
    const expired = await new SignJWT(decodeJwt(a.accessToken))
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setExpirationTime(1)
      .sign(key);
    await people(expired, 401);
    await app.close();
    app = make();
    const rotated = await post('refresh', { refreshToken: a.refreshToken });
    assert.notEqual(rotated.refreshToken, a.refreshToken);
    assert.equal((await people(rotated.accessToken, 200)).total, 1);
    await post('refresh', { refreshToken: a.refreshToken }, 401);
    await people(rotated.accessToken, 401);
    await post('refresh', { refreshToken: rotated.refreshToken }, 401);
    const login = await post('login', credentials);
    await post('logout', { refreshToken: login.refreshToken }, 204);
    await people(login.accessToken, 401);
    await post('refresh', { refreshToken: login.refreshToken }, 401);
    const race = await Promise.all(
      [1, 2].map(() =>
        app.inject({
          method: 'POST',
          url: '/api/v1/auth/refresh',
          payload: { refreshToken: b.refreshToken },
        }),
      ),
    );
    assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 401]);
    await people(race.find((r) => r.statusCode === 200)!.json().accessToken, 401);
    let status = 0;
    for (let i = 0; i < 22; i++)
      status = (await app.inject({ url: '/api/v1/auth/login', method: 'POST', payload: {} })).statusCode;
    assert.equal(status, 429);
  } finally {
    await app.close();
  }
}
