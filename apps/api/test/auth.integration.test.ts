import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { authResponseSchema } from '@krikbuzz/shared';
import { SignJWT, jwtVerify } from 'jose';
import request from 'supertest';
import { seed, SeedError } from '../src/seed.js';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { startScheduler } from '../src/simulation.js';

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
  for (const response of [signup, login]) {
    const { payload } = await jwtVerify(response.body.token, key, {
      algorithms: ['HS256'],
      issuer: 'krikbuzz-live',
      audience: 'krikbuzz-api',
      requiredClaims: ['exp', 'iat'],
    });
    assert.equal(payload.sub, user.id);
    assert.equal(payload.exp! - payload.iat!, 3600);
    assert.deepEqual(Object.keys(payload).sort(), [
      'aud',
      'exp',
      'iat',
      'iss',
      'sub',
    ]);
  }
});

test('wrong password and unknown email give the same generic login failure', async () => {
  const { api, email, password } = fixture();
  await api
    .post('/api/auth/signup')
    .send({ email, password, name: 'Sam' })
    .expect(201);
  const wrongPassword = await api
    .post('/api/auth/login')
    .send({ email, password: 'incorrect-password' })
    .expect(401);
  const unknown = await api
    .post('/api/auth/login')
    .send({ email: fixture().email, password })
    .expect(401);
  assert.deepEqual(wrongPassword.body, unknown.body);
  assert.equal(unknown.body.error.code, 'INVALID_CREDENTIALS');
});

test('concurrent duplicate signups persist only one user', async () => {
  const { api, email, password } = fixture();
  const responses = await Promise.all(
    [email, ' ' + email.toUpperCase() + ' '].map((address) =>
      api
        .post('/api/auth/signup')
        .send({ email: address, password, name: 'Sam' }),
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
      .post('/api/auth/login')
      .send({ email, password, ...fields })
      .expect(400);
    await api
      .post(signup)
      .send({ email, password, name: 'Sam', ...fields })
      .expect(400);
  }
  for (const fields of [
    { name: ' ' },
    { name: 'bad\0name' },
    { password: 'short' },
    { email: 'malformed' },
  ]) {
    await api
      .post(signup)
      .send({ name: 'Sam', email, password, ...fields })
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
  const before = await db.match.findUniqueOrThrow({ where: { id: 'demo' } });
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
  for (const claims of [
    { iss: 'other' },
    { aud: 'other' },
    { exp: undefined },
    { sub: 'invalid' },
  ]) {
    const invalid = await new SignJWT({
      iss: 'krikbuzz-live',
      aud: 'krikbuzz-api',
      sub: user.id,
      exp: Math.floor(Date.now() / 1000) + 60,
      ...claims,
    })
      .setProtectedHeader({ alg: 'HS256' })
      .sign(key);
    await api.post(simulate).auth(invalid, { type: 'bearer' }).expect(401);
  }
  await api.post(simulate).auth(token, { type: 'bearer' }).expect(403);

  const misleading = await new SignJWT({ role: 'admin' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer('krikbuzz-live')
    .setAudience('krikbuzz-api')
    .setSubject(user.id)
    .setExpirationTime('1h')
    .sign(key);
  await api.post(simulate).auth(misleading, { type: 'bearer' }).expect(403);
  await assert.rejects(
    seed(db, { ADMIN_EMAIL: email.toUpperCase(), ADMIN_PASSWORD: password }),
    SeedError,
  );
  await api.post(simulate).auth(token, { type: 'bearer' }).expect(403);
  assert.deepEqual(
    await db.match.findUniqueOrThrow({ where: { id: 'demo' } }),
    before,
  );
  await db.user.update({ where: { id: user.id }, data: { role: 'admin' } });
  await api.post(simulate).auth(token, { type: 'bearer' }).expect(200);
  await db.user.update({ where: { id: user.id }, data: { role: 'fan' } });
  await api.post(simulate).auth(token, { type: 'bearer' }).expect(403);
  await db.user.update({
    where: { id: user.id },
    data: { role: 'admin', enabled: false },
  });
  await api.post(simulate).auth(token, { type: 'bearer' }).expect(403);
  await assert.rejects(
    seed(db, { ADMIN_EMAIL: email, ADMIN_PASSWORD: password }),
    SeedError,
  );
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

test('bootstrap admin can log in and repeated seed preserves its identity and password', async () => {
  const { api, email, password } = fixture();
  const config = {
    ADMIN_EMAIL: ' ' + email.toUpperCase() + ' ',
    ADMIN_PASSWORD: password,
    ADMIN_NAME: ' Operator ',
  };
  await seed(db, config);
  await seed(db, {
    ...config,
    ADMIN_PASSWORD: randomBytes(32).toString('hex'),
  });
  const login = await api
    .post('/api/auth/login')
    .send({ email, password })
    .expect(200);
  const { user, token } = authResponseSchema.parse(login.body);
  assert.deepEqual(login.body.user, {
    id: user.id,
    email,
    name: 'Operator',
    role: 'admin',
  });
  const stored = await db.user.findUniqueOrThrow({ where: { id: user.id } });
  assert.match(stored.passwordHash, /^\$argon2id\$/);
  const simulate = '/api/matches/demo/simulate';
  const post = () => api.post(simulate).auth(token, { type: 'bearer' });
  await post().send({ kind: 'WICKET' }).expect(400);
  await api
    .post('/api/matches/unknown/simulate')
    .auth(token, { type: 'bearer' })
    .expect(404);
  const before = await db.match.update({
    where: { id: 'demo' },
    data: { nextDueAt: new Date(0) },
  });
  const results = await Promise.all([post().expect(200), post().expect(200)]);
  const lastSeq = Number(before.lastSeq) + 1;
  assert.deepEqual(results.map((r) => r.body.advanced).sort(), [false, true]);
  for (const r of results)
    assert.deepEqual(r.body, {
      matchId: 'demo',
      lastSeq,
      advanced: r.body.advanced,
    });
  const listing = await api.get('/api/matches').expect(200);
  const ball = await db.ball.findUniqueOrThrow({
    where: { matchId_seq: { matchId: 'demo', seq: BigInt(lastSeq) } },
    include: { commentary: true },
  });
  assert.equal(ball.commentary?.state, 'QUEUED');
  const live = listing.body.matches.find(
    (m: { id: string }) => m.id === 'demo',
  );
  assert.equal(live.lastSeq, lastSeq);
  assert.deepEqual(live.active, (ball.afterJson as { active: unknown }).active);
  assert.equal(
    await db.outbox.count({ where: { dedupeKey: 'ball:demo:' + lastSeq } }),
    1,
  );
  await seed(db, {});
  assert.equal(
    (await db.match.findUniqueOrThrow({ where: { id: 'demo' } })).lastSeq,
    BigInt(lastSeq),
  );
});

test('two scheduler instances and an authorized admin share one due delivery', async () => {
  const { api, email, password } = fixture();
  await seed(db, { ADMIN_EMAIL: email, ADMIN_PASSWORD: password });
  const login = await api
    .post('/api/auth/login')
    .send({ email, password })
    .expect(200);
  const { token } = authResponseSchema.parse(login.body);
  const replica = createDatabase(url!);
  const matchId = 'demo';
  const before = await db.match.update({
    where: { id: matchId },
    data: { nextDueAt: new Date(0) },
  });
  const stopFirst = startScheduler(db);
  const stopSecond = startScheduler(replica);
  try {
    const result = await api
      .post('/api/matches/demo/simulate')
      .auth(token, { type: 'bearer' })
      .expect(200);
    assert.equal(result.body.lastSeq, Number(before.lastSeq) + 1);
  } finally {
    await Promise.all([stopFirst(), stopSecond()]);
    await replica.$disconnect();
  }
  const where = { matchId, seq: { gt: before.lastSeq } };
  assert.equal(await db.ball.count({ where }), 1);
  assert.equal(await db.commentary.count({ where }), 1);
  assert.equal(
    await db.outbox.count({
      where: { dedupeKey: 'ball:demo:' + (before.lastSeq + 1n) },
    }),
    1,
  );
});
