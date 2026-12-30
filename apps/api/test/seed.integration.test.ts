import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createDatabase } from '../src/db.js';
import { startGame } from '../src/game.js';
import type { Prisma } from '../src/generated/prisma/client.js';
import type { Outcome } from '../src/scoring.js';
import { seed, SeedError } from '../src/seed.js';
import { recordDelivery, startScheduler } from '../src/simulation.js';

const url = process.env.TEST_DATABASE_URL;
assert.ok(url, 'Set TEST_DATABASE_URL to a migrated PostgreSQL test database.');
const db = createDatabase(url);
after(() => db.$disconnect());

test('concurrent seed initializes one enabled demo and preserves its schedule and active game', async () => {
  await Promise.all([seed(db, {}), seed(db, {})]);
  const read = () =>
    db.match.findUniqueOrThrow({
      where: { id: 'demo' },
      include: {
        games: {
          where: { state: 'ACTIVE' },
          include: {
            sides: {
              include: {
                players: { orderBy: { position: 'asc' } },
                innings: {
                  orderBy: { innings: 'asc' },
                  include: { overs: { orderBy: { over: 'asc' } } },
                },
              },
              orderBy: { side: 'asc' },
            },
          },
        },
      },
    });
  const match = await read();
  assert.equal(match.enabled, true);
  assert.equal(match.games.length, 1);
  const game = match.games[0]!;
  assert.deepEqual(
    game.sides.map((s) => s.side),
    ['A', 'B'],
  );
  for (const side of game.sides) {
    assert.deepEqual(
      side.players.map((p) => p.position),
      Array.from({ length: 11 }, (_, i) => i + 1),
    );
  }
  const periods = game.sides.flatMap((side) => side.innings);
  assert.equal(periods.length, 2);
  assert.equal(periods.filter((i) => i.state === 'ACTIVE').length, 1);
  for (const innings of periods) {
    assert.deepEqual(
      innings.overs.map((o) => o.over),
      [1, 2, 3, 4, 5],
    );
  }
  if (match.lastSeq === 0n) {
    assert.equal(game.cycle, 1);
    assert.deepEqual(
      periods.map((i) => [
        i.state,
        i.strikerPosition,
        i.partnerPosition,
        i.runs,
        i.wickets,
        i.legalBalls,
      ]),
      [
        ['ACTIVE', 1, 2, 0, 0, 0],
        ['WAITING', null, null, 0, 0, 0],
      ],
    );
    assert.ok(
      periods.every((i) => i.overs.every((o) => o.state === 'PENDING')),
    );
    assert.equal(await db.ball.count({ where: { matchId: 'demo' } }), 0);
  }
  await seed(db, {
    SIMULATOR_SEED: String(match.simulationSeed === 0 ? 1 : 0),
  });
  for (const value of ['', '-1', '3.5', '2147483648'])
    await assert.rejects(seed(db, { SIMULATOR_SEED: value }), SeedError);
  assert.deepEqual(await read(), match);
});

test('a winning wide rolls to a new game with continuous history, and rollback undoes the whole tick', async () => {
  const id = randomUUID();
  const rollback = new Error('roll back test match');
  await assert.rejects(
    db.$transaction(
      async (tx) => {
        const match = await tx.match.create({ data: { id } });
        const gameId = await startGame(tx, id, 1);
        const deliver = async (outcome: Outcome) => {
          const frame = await recordDelivery(tx, match, new Date(), outcome);
          match.lastSeq++;
          assert.equal(frame.seq, Number(match.lastSeq));
          return frame;
        };
        for (let i = 0; i < 9; i++)
          await deliver({ kind: 'WICKET', batRuns: 0 });
        const closure = await deliver({ kind: 'WICKET', batRuns: 0 });
        assert.equal(closure.endReason, 'ALL_OUT');
        assert.equal(closure.active.target, 1);
        assert.equal(closure.active.innings, 2);
        const winning = await deliver({ kind: 'WIDE', batRuns: 0 });
        assert.equal(winning.result, 'B');
        assert.equal(winning.score.legalBalls, 0);
        assert.equal(winning.gameId, gameId);
        assert.equal(winning.active.cycle, 2);
        assert.notEqual(winning.active.gameId, gameId);
        assert.equal(
          await tx.over.count({ where: { gameId, state: 'VOID' } }),
          7,
        );
        assert.equal(
          await tx.over.count({ where: { gameId, state: 'SETTLED' } }),
          3,
        );
        const next = await deliver({ kind: 'NO_BALL', batRuns: 0 });
        assert.equal(next.gameId, winning.active.gameId);
        assert.equal(next.active.predictionTarget?.over, 2);
        assert.equal(next.seq, 12);
        const where = { matchId: id };
        assert.equal(await tx.ball.count({ where }), 12);
        assert.equal(await tx.commentary.count({ where }), 12);
        assert.equal(await tx.outbox.count({ where }), 15);
        throw rollback;
      },
      { timeout: 15000 },
    ),
    rollback,
  );
  assert.equal(await db.match.findUnique({ where: { id } }), null);
  assert.equal(await db.ball.count({ where: { matchId: id } }), 0);
  assert.equal(await db.outbox.count({ where: { matchId: id } }), 0);
});

test('PostgreSQL rejects duplicate active games, invalid outcomes, rewritten history and invalid buckets', async () => {
  const matchId = randomUUID();
  const rejectWrite = async (
    write: (tx: Prisma.TransactionClient, gameId: string) => Promise<unknown>,
    code: string,
  ) => {
    await assert.rejects(
      db.$transaction(async (tx) => {
        const match = await tx.match.create({ data: { id: matchId } });
        const gameId = await startGame(tx, matchId, 1);
        await recordDelivery(tx, match, new Date(), {
          kind: 'LEGAL',
          batRuns: 1,
        });
        await write(tx, gameId);
        throw new Error('Invalid write accepted');
      }),
      { code },
    );
  };
  await rejectWrite(
    (tx) => tx.game.create({ data: { matchId, cycle: 2 } }),
    'P2002',
  );
  await rejectWrite(
    (tx, gameId) =>
      tx.ball.create({
        data: {
          matchId,
          seq: 2n,
          gameId,
          innings: 1,
          over: 1,
          side: 'A',
          strikerPosition: 1,
          kind: 'WIDE',
          batRuns: 4,
          extras: 1,
          wicket: false,
          afterJson: {},
        },
      }),
    'P2039',
  );
  await rejectWrite(
    (tx) => tx.$executeRaw`DELETE FROM balls WHERE "matchId" = ${matchId}`,
    'P2010',
  );
  await rejectWrite(
    (tx, gameId) =>
      tx.over.updateMany({
        where: { gameId, innings: 1, over: 1 },
        data: { state: 'SETTLED', actualBucket: '11+' },
      }),
    'P2039',
  );
});

test('scheduler advances the seeded game without an admin and resumes at the stored cursor', async () => {
  await seed(db, {});
  const where = { id: 'demo' };
  const before = await db.match.update({
    where,
    data: { nextDueAt: new Date(0) },
  });
  const stop = startScheduler(db);
  try {
    const deadline = Date.now() + 8000;
    let match = before;
    while (match.lastSeq < before.lastSeq + 2n && Date.now() < deadline) {
      await delay(100);
      match = await db.match.findUniqueOrThrow({ where });
    }
    assert.equal(match.lastSeq, before.lastSeq + 2n);
    const balls = await db.ball.findMany({
      where: { matchId: 'demo', seq: { gt: before.lastSeq } },
      orderBy: { seq: 'asc' },
    });
    assert.deepEqual(
      balls.map((b) => b.seq),
      [before.lastSeq + 1n, before.lastSeq + 2n],
    );
    assert.ok(
      balls[1]!.recordedAt.getTime() - balls[0]!.recordedAt.getTime() >= 2500,
    );
  } finally {
    await stop();
  }
});
