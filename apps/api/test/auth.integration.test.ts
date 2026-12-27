import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { authResponseSchema } from '@krikbuzz/shared';
import { SignJWT } from 'jose';
import request from 'supertest';
import { seed } from '../src/seed.js';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';

const url = process.env.TEST_DATABASE_URL;
assert.ok(url, 'Set TEST_DATABASE_URL to a migrated PostgreSQL test database.');
const db = createDatabase(url);
const key = randomBytes(32);
const emails = new Set<string>();

after(async () => {
  try {
    await db.user.deleteMany({
      where: { emailNormalized: { in: [...emails] } },
    });
  } finally {
    await db.$disconnect();
  }
});

function fixture() {
  const api = request(createApp(db, key.toString('hex')));
  const email = `${randomUUID()}@example.org`;
  emails.add(email);
  return { api, email, password: randomBytes(24).toString('hex') };
}

test('signup and login normalize identity, avoid secret fields and store salted hashes', async () => {
  const { api, email, password } = fixture();
  const signup = await api
    .post('/api/auth/signup')
    .send({
      email: ` ${email.toUpperCase()} `,
      password,
      name: ' Sam ',
    })
    .expect(201)
    .expect('Cache-Control', 'no-store');
  const { user } = authResponseSchema.parse(signup.body);
  assert.deepEqual(user, { id: user.id, email, name: 'Sam', role: 'fan' });
  assert.deepEqual(Object.keys(signup.body).sort(), ['token', 'user']);
  assert.deepEqual(signup.body.user, user);
  const first = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  assert.match(first.passwordHash, /^\$argon2id\$/);
  assert.ok(
    !signup.text.includes(password) &&
      !signup.text.includes(first.passwordHash),
  );

  const otherEmail = fixture().email;
  await api
    .post('/api/auth/signup')
    .send({ email: otherEmail, password, name: 'Sam' })
    .expect(201);
  const second = await db.user.findUniqueOrThrow({
    where: { emailNormalized: otherEmail },
  });
  assert.notEqual(first.passwordHash, second.passwordHash);

  const login = await api
    .post('/api/auth/login')
    .send({ email, password })
    .expect(200);
  assert.deepEqual(authResponseSchema.parse(login.body).user, user);
  assert.deepEqual(login.body.user, user);
  await api
    .post('/api/auth/login')
    .send({ email, password: 'incorrect-password' })
    .expect(401);
  await api
    .post('/api/auth/login')
    .send({ email: fixture().email, password })
    .expect(401);
});

test('concurrent duplicate signups persist only one user', async () => {
  const { api, email, password } = fixture();
  const responses = await Promise.all(
    ['Sam', 'Alex'].map((name) =>
      api.post('/api/auth/signup').send({ email, password, name }),
    ),
  );
  assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409]);
  assert.equal(
    responses.find(({ status }) => status === 409)?.body.error.code,
    'EMAIL_TAKEN',
  );
  assert.equal(await db.user.count({ where: { emailNormalized: email } }), 1);
});

test('auth validates body shape, media type and size before writes', async () => {
  const { api, email, password } = fixture();
  const signup = '/api/auth/signup';
  for (const fields of [{ role: 'admin' }, { userId: randomUUID() }]) {
    await api
      .post(signup)
      .send({ email, password, name: 'Sam', ...fields })
      .expect(400);
  }
  await api
    .post(signup)
    .set('Content-Type', 'application/json')
    .send('{')
    .expect(400);
  await api.post(signup).type('text').send('text').expect(415);
  await api
    .post(signup)
    .send({ email, password, name: 'a'.repeat(17 * 1024) })
    .expect(413);
  assert.equal(await db.user.count({ where: { emailNormalized: email } }), 0);
});

test('admin guard validates bearer tokens and reads current role and enabled state', async () => {
  const { api, email, password } = fixture();
  const { body } = await api
    .post('/api/auth/signup')
    .send({ email, password, name: 'Sam' })
    .expect(201);
  const { token, user } = authResponseSchema.parse(body);
  const simulate = '/api/matches/demo/simulate';
  await seed(db, {});
  await api.post(simulate).expect(401);
  const signatureStart = token.lastIndexOf('.') + 1;
  const replacement = token[signatureStart] === 'a' ? 'b' : 'a';
  const changedToken =
    token.slice(0, signatureStart) +
    replacement +
    token.slice(signatureStart + 1);
  await api.post(simulate).auth(changedToken, { type: 'bearer' }).expect(401);
  const expired = await new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('krikbuzz-live')
    .setAudience('krikbuzz-api')
    .setSubject(user.id)
    .setExpirationTime(1)
    .sign(key);
  await api.post(simulate).auth(expired, { type: 'bearer' }).expect(401);
  await api.post(simulate).auth(token, { type: 'bearer' }).expect(403);

  await db.user.update({ where: { id: user.id }, data: { role: 'admin' } });
  await api.post(simulate).auth(token, { type: 'bearer' }).expect(200);
  await db.user.update({ where: { id: user.id }, data: { role: 'fan' } });
  await api.post(simulate).auth(token, { type: 'bearer' }).expect(403);
  await db.user.update({
    where: { id: user.id },
    data: { role: 'admin', enabled: false },
  });
  await api.post(simulate).auth(token, { type: 'bearer' }).expect(403);
  await api.post('/api/auth/login').send({ email, password }).expect(403);
});

test('authentication routes share a per-process IP admission limit', async () => {
  const { api } = fixture();
  for (let i = 0; i < 20; i++) {
    await api.post('/api/auth/login').send({}).expect(400);
  }
  await api
    .post('/api/auth/signup')
    .send({})
    .expect(429)
    .expect('Retry-After', /^\d+$/);
});
