import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, test, type TestContext } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createDatabase } from '../src/db.js';
import { startGame } from '../src/game.js';
import { historyPages } from '../src/history.js';
import { recordDelivery, tick } from '../src/simulation.js';
import type { Outcome } from '../src/scoring.js';
import { generateOutcome } from '../src/simulator.js';

const url = process.env.TEST_DATABASE_URL;
assert.ok(url, 'Set TEST_DATABASE_URL to a migrated PostgreSQL test database.');
const db = createDatabase(url);
const api = request(createApp(db, randomBytes(32).toString('hex')));
after(() => db.$disconnect());

async function channel(t: TestContext) {
  const id = randomUUID();
  await db.$transaction(async (tx) => {
    await tx.match.create({
      data: { id, simulationSeed: 42, nextDueAt: new Date(0) },
    });
    await startGame(tx, id, 1);
  });
  // Ball history is immutable. Keep test channels out of later scheduler runs.
  t.after(async () => {
    await db.match.update({ where: { id }, data: { enabled: false } });
  });
  return id;
}

test('public history defaults to zero, validates cursors and hides disabled matches', async (t) => {
  const id = await channel(t);
  const path = '/api/matches/' + id;
  await api.get(path + '/balls').expect(200, { balls: [] });
  for (const input of [
    '',
    '-1',
    '1.5',
    '1e1',
    'NaN',
    '0x1',
    '%200',
    '0&since=0',
    '9007199254740992',
  ]) {
    const res = await api.get(path + '/balls?since=' + input).expect(400);
    assert.equal(res.body.error.code, 'INVALID_CURSOR');
  }
  const ahead = await api
    .get(path + '/balls?since=9007199254740991')
    .expect(409);
  assert.equal(ahead.body.error.code, 'CURSOR_AHEAD');
  await api.get('/api/matches/missing/balls').expect(404);
  await db.match.update({ where: { id }, data: { enabled: false } });
  await api.get(path + '/balls').expect(404);
  await api.get(path + '/scorecard').expect(404);
  assert.equal(await tick(db, id), null);
  const listing = await api.get('/api/matches').expect(200);
  assert.ok(!listing.body.matches.some((m: { id: string }) => m.id === id));
  assert.ok(!listing.text.includes('simulationSeed'));
});

test('history spans pages and games, freezes its head during a commit, and reports current player figures', async (t) => {
  const matchId = await channel(t);
  const path = '/api/matches/' + matchId;
  const where = { id: matchId };
  const dot = { kind: 'LEGAL', batRuns: 0 } as const;
  const outcomes: Outcome[] = [
    // First game drawn after 60 legal balls. Second game won on the last ball.
    ...Array<Outcome>(119).fill(dot),
    { kind: 'LEGAL', batRuns: 6 },
    { kind: 'WIDE', batRuns: 0 },
    { kind: 'NO_BALL', batRuns: 0 },
    { kind: 'LEGAL', batRuns: 4 },
    { kind: 'LEGAL', batRuns: 1 },
    dot,
    { kind: 'WICKET', batRuns: 0 },
    dot,
    dot,
    { kind: 'LEGAL', batRuns: 6 },
    dot,
    dot,
    dot,
  ];
  await db.$transaction(
    async (tx) => {
      const match = await tx.match.update({
        where,
        data: { nextDueAt: new Date(0) },
      });
      for (const outcome of outcomes) {
        await recordDelivery(tx, match, new Date(), outcome);
        match.lastSeq++;
      }
    },
    { timeout: 30000 },
  );
  const snapshot = await db.ball.findMany({
    where: { matchId },
    orderBy: { seq: 'asc' },
    select: { afterJson: true },
  });
  const frames = snapshot.map((b) => b.afterJson);
  const all = await api.get(path + '/balls').expect(200);
  assert.deepEqual({ balls: frames }, all.body);
  assert.equal(all.body.balls[59].result, 'TIE');
  assert.equal(all.body.balls[119].result, 'B');
  assert.equal(all.body.balls[119].endReason, 'TARGET_REACHED');
  assert.equal(all.body.balls[119].active.cycle, 3);
  assert.equal(all.body.balls[120].seq, 121);
  assert.equal(all.body.balls[120].active.predictionTarget.over, 2);
  assert.deepEqual(all.body.balls[127].score, {
    runs: 7,
    legalBalls: 6,
    wickets: 1,
    overs: '1.0',
    runRate: 7,
  });
  for (const since of [0, 2, 59, 64, 120, 132])
    await api
      .get(path + '/balls?since=' + since)
      .expect(200, { balls: frames.slice(since) });

  const card = (await api.get(path + '/scorecard').expect(200)).body;
  assert.equal(card.asOfSeq, 132);
  assert.equal(card.gameId, all.body.balls[119].active.gameId);
  assert.equal(card.players.length, 22);
  assert.equal(card.players[0].batting.runs, 11);
  assert.equal(card.players[0].batting.fours, 1);
  assert.equal(card.players[0].batting.sixes, 1);
  assert.equal(card.players[1].batting.out, true);
  assert.equal(card.players[21].bowling.runs, 7);
  assert.equal(card.players[20].bowling.runs, 6);
  assert.equal(card.players[21].bowling.wickets, 1);

  const reader = historyPages(db, matchId, 0n, 132n);
  const first = await reader.next();
  assert.ok(!first.done && first.value.length < frames.length);
  await db.match.update({ where, data: { nextDueAt: new Date(0) } });
  assert.equal((await tick(db, matchId))?.lastSeq, 133);
  const observed = [...first.value];
  for await (const page of reader) observed.push(...page);
  assert.deepEqual(observed, frames);
  const delta = await api.get(path + '/balls?since=132').expect(200);
  assert.equal(delta.body.balls.length, 1);
  assert.equal(delta.body.balls[0].seq, 133);
});

test('a failed outbox write rolls back facts, score, work and cursor, then the same draw commits once', async (t) => {
  const matchId = await channel(t);
  const where = { id: matchId };
  const before = await db.match.findUniqueOrThrow({ where });
  const conflict = await db.outbox.create({
    data: {
      matchId,
      kind: 'ball',
      dedupeKey: 'ball:' + matchId + ':1',
      payload: {},
    },
  });
  await assert.rejects(tick(db, matchId), { code: 'P2002' });
  assert.deepEqual(await db.match.findUniqueOrThrow({ where }), before);
  assert.equal(await db.ball.count({ where: { matchId } }), 0);
  assert.equal(await db.commentary.count({ where: { matchId } }), 0);
  assert.equal(
    await db.over.count({
      where: { period: { squad: { game: { matchId } } }, state: 'PENDING' },
    }),
    10,
  );
  await db.outbox.delete({ where: { id: conflict.id } });
  const other = createDatabase(url!);
  try {
    const results = await Promise.all([
      tick(db, matchId),
      tick(other, matchId),
      tick(db, matchId),
    ]);
    assert.equal(results.filter((r) => r?.advanced).length, 1);
    assert.ok(results.every((r) => r?.lastSeq === 1));
  } finally {
    await other.$disconnect();
  }
  const ball = await db.ball.findFirstOrThrow({ where: { matchId } });
  assert.deepEqual(
    { kind: ball.kind, batRuns: ball.batRuns },
    generateOutcome(42, 1n),
  );
  assert.equal(await db.commentary.count({ where: { matchId } }), 1);
  assert.equal(await db.outbox.count({ where: { matchId, kind: 'ball' } }), 1);
  const saved = await db.match.findUniqueOrThrow({ where });
  assert.equal(saved.nextDueAt.getTime() - ball.recordedAt.getTime(), 2500);
  const restarted = createDatabase(url!);
  try {
    assert.deepEqual(await tick(restarted, matchId), {
      matchId,
      lastSeq: 1,
      advanced: false,
    });
    await restarted.match.update({ where, data: { nextDueAt: new Date(0) } });
    assert.deepEqual(await tick(restarted, matchId), {
      matchId,
      lastSeq: 2,
      advanced: true,
    });
    const second = await restarted.ball.findUniqueOrThrow({
      where: { matchId_seq: { matchId, seq: 2n } },
    });
    assert.deepEqual(
      { kind: second.kind, batRuns: second.batRuns },
      generateOutcome(42, 2n),
    );
    assert.equal(second.gameId, ball.gameId);
    assert.equal(second.strikerPosition, 1);
    assert.deepEqual(
      await restarted.ball.findUniqueOrThrow({
        where: { matchId_seq: { matchId, seq: 1n } },
      }),
      ball,
    );
  } finally {
    await restarted.$disconnect();
  }
});
