import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { readAdmin } from '../src/seed.js';
import { readEnv } from '../src/env.js';

const env = {
  DATABASE_URL: 'postgresql://localhost/krikbuzz',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: randomBytes(32).toString('hex'),
};

test('environment supplies local defaults and parses the configured API port', () => {
  assert.deepEqual(readEnv(env), { ...env, HOST: '127.0.0.1', PORT: 3000 });
  assert.equal(readEnv({ ...env, PORT: '3001' }).PORT, 3001);
});

test('environment rejects invalid settings without printing supplied values', () => {
  const invalid = {
    DATABASE_URL: 'https://private-value.invalid',
    REDIS_URL: 'https://private-value.invalid',
    JWT_SECRET: 'private-value',
    PORT: '99999',
  };
  for (const [key, value] of Object.entries(invalid)) {
    assert.throws(() => readEnv({ ...env, [key]: value }), {
      message: `Invalid environment variables: ${key}`,
    });
  }
  assert.throws(() => readEnv({ ...env, PORT: '3e3' }), /PORT/);
  assert.throws(() => readEnv({}), /DATABASE_URL, REDIS_URL, JWT_SECRET/);
});

test('admin bootstrap is optional and rejects partial or invalid configuration without leaking it', () => {
  const ADMIN_EMAIL = 'ops@example.org';
  const ADMIN_PASSWORD = randomBytes(24).toString('hex');
  assert.equal(readAdmin({}), undefined);
  for (const config of [
    { ADMIN_EMAIL },
    { ADMIN_PASSWORD },
    { ADMIN_EMAIL, ADMIN_PASSWORD: 'short' },
    { ADMIN_EMAIL: 'bad', ADMIN_PASSWORD },
  ]) {
    assert.throws(
      () => readAdmin(config),
      (error: Error) =>
        error.message.startsWith('Invalid admin configuration') &&
        !error.message.includes(ADMIN_PASSWORD) &&
        !error.message.includes(ADMIN_EMAIL),
    );
  }
});
