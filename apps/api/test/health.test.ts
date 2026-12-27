import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';

test('public health returns the exact liveness response without storage', async () => {
  const db = createDatabase('postgresql://unused@127.0.0.1:1/unused');
  try {
    await request(createApp(db, randomBytes(32).toString('hex')))
      .get('/api/health')
      .expect(200)
      .expect('Content-Type', /application\/json/)
      .expect('{"status":"ok"}');
  } finally {
    await db.$disconnect();
  }
});
