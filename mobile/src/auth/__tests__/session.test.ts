import assert from 'node:assert/strict';
import { it as test } from 'node:test';
import { createSessionClient } from '../sessionClient.ts';
import { createMemorySessionStore } from '../sessionStore.ts';
import { computeLoanPosition } from '../../domain/__tests__/interestEngine.ts';
import { createLedgerApiClient } from '../../api/ledgerApiClient.ts';

test('session survives restart, parallel reads rotate once, logout clears and invalidates the old owner', async () => {
  const store = createMemorySessionStore();
  const user = { id: 'aaaaaaaa-1111-2222-3333-444444444444', email: 'test@example.test' };
  const requests: string[] = [];
  const send: typeof fetch = async (url) => {
    const path = String(url).split('/').at(-1)!;
    requests.push(path);
    if (path === 'logout') return new Response(null, { status: 204 });
    return Response.json({
      user,
      accessToken: path,
      refreshToken: 'r-' + path,
      expiresAtUtc: new Date(Date.now() + (path === 'login' ? 0 : 900000)).toISOString(),
    });
  };
  const setup = () => createSessionClient('https://test', store, () => {}, send);
  await setup().enter('login', user.email, 'password-test');
  const client = setup();
  await client.restore();
  assert.deepEqual(await Promise.all([client.token(user.id), client.token(user.id)]), [
    'refresh',
    'refresh',
  ]);
  assert.equal((await store.getSession())?.refreshToken, 'r-refresh');
  await assert.rejects(client.token('someone-else'));
  await client.logout();
  assert.equal(await store.getSession(), null);
  assert.deepEqual(requests, ['login', 'refresh', 'logout']);
  await assert.rejects(client.token(user.id));
});

test('unavailable network keeps saved session, rejected refresh clears it', async () => {
  const store = createMemorySessionStore();
  const user = { id: 'aaaaaaaa-1111-2222-3333-444444444444', email: 'test@example.test' };
  await store.saveSession({
    user,
    accessToken: 'a',
    refreshToken: 'r',
    expiresAtUtc: new Date(0).toISOString(),
  });
  let offline = true;
  const client = createSessionClient(
    'https://test',
    store,
    () => {},
    async () => {
      if (offline) throw Error('offline');
      return new Response(null, { status: 401 });
    },
  );
  await client.restore();
  await assert.rejects(client.token(user.id));
  assert.ok(await store.getSession());
  offline = false;
  await assert.rejects(client.token(user.id));
  assert.equal(await store.getSession(), null);
});

test('snapshot conflict restarts all reads at the next checkpoint', async () => {
  let rev = 0;
  const api = createLedgerApiClient({
    baseUrl: 'https://test',
    fetchImpl: async (url) => {
      const u = new URL(String(url));
      if (u.pathname.endsWith('/freshness')) return Response.json({ snapshot: String(++rev) });
      if (u.searchParams.get('snapshot') === '1')
        return Response.json({ error: { code: 'SNAPSHOT_CHANGED' } }, { status: 409 });
      return Response.json({ items: [], total: 0 });
    },
  });
  assert.equal((await api.fetchSnapshot()).snapshot, '2');
});

test('calendar-month ledger matches backend across leap February', () => {
  const date = '2024-01-01';
  const result = computeLoanPosition(
    {
      id: 'loan',
      direction: 'LENT',
      currency: 'INR',
      interestMethod: 'REDUCING_SIMPLE',
      agreedPrincipalPaise: 1000000n,
      includeStartDate: true,
      calendarMonthProration: true,
      dayCountConvention: 'ACTUAL_ACTUAL',
      ratePeriods: [{ effectiveFrom: date, ratePeriod: 'MONTHLY', ratePpm: 100000n }],
    },
    [
      {
        id: 'tx',
        effectiveDate: date,
        type: 'DISBURSEMENT',
        allocations: [{ loanId: 'loan', component: 'PRINCIPAL', amountPaise: 1000000n }],
      },
    ],
    '2024-02-15',
  );
  assert.equal(result.interestAccruedPaise, 148276n);
});
