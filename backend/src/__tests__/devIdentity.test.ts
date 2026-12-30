import assert from 'node:assert/strict';
import { test } from 'node:test';
import { developmentIdentity } from '../devIdentity.ts';

test('test credentials require explicit opt-in, development and unique secrets', () => {
  const token = 'a'.repeat(40);
  const env = {
    NODE_ENV: 'development',
    ENABLE_DEV_IDENTITIES: 'true',
    DEV_IDENTITIES: JSON.stringify([
      { ownerId: 'a', token },
      { ownerId: 'b', token: 'b'.repeat(40) },
    ]),
  };
  assert.equal(developmentIdentity({ ...env, ENABLE_DEV_IDENTITIES: undefined }), undefined);
  for (const NODE_ENV of ['production', 'test', undefined])
    assert.throws(() => developmentIdentity({ ...env, NODE_ENV }), /development mode/);
  assert.throws(() => developmentIdentity({ ...env, SYNC_API_TOKEN: token }), /distinct/);
  assert.throws(() => developmentIdentity({ ...env, DEV_IDENTITIES: '[]' }), /distinct/);
  const authenticate = developmentIdentity(env)!;
  assert.equal(authenticate('Bearer ' + token), 'a');
  assert.equal(authenticate('Bearer b'), null);
  assert.equal(authenticate(), null);
});
