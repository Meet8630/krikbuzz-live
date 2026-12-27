import { randomInt } from 'node:crypto';
import type { Match, Prisma, PrismaClient } from './generated/prisma/client.js';
import { startGame } from './game.js';
import { applyDelivery, score, type Outcome } from './scoring.js';

type Tx = Prisma.TransactionClient;

export async function activeView(tx: Tx, matchId: string) {
  const period = await tx.innings.findFirstOrThrow({
    where: { state: 'ACTIVE', squad: { game: { matchId, state: 'ACTIVE' } } },
    include: {
      squad: { include: { game: { include: { sides: true } } } },
      overs: { where: { state: 'PENDING' }, orderBy: { over: 'asc' }, take: 1 },
    },
  });
  const { gameId, innings, target } = period;
  const { cycle, sides } = period.squad.game;
  const pending = period.overs[0];
  return {
    gameId,
    cycle,
    teams: Object.fromEntries(sides.map((s) => [s.side, s.teamName])),
    innings,
    score: score(period),
    target,
    predictionTarget: pending ? { gameId, innings, over: pending.over } : null,
  };
}

async function generateOutcome(tx: Tx, matchId: string): Promise<Outcome> {
  const roll = randomInt(100);
  if (roll < 10) {
    const last = await tx.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'desc' },
      take: 2,
      select: { extras: true },
    });
    if (last.length < 2 || last.some((ball) => !ball.extras)) {
      return { kind: roll < 5 ? 'WIDE' : 'NO_BALL', batRuns: 0 };
    }
  }
  if (roll >= 90) return { kind: 'WICKET', batRuns: 0 };
  const runs = [0, 0, 0, 1, 1, 1, 2, 2, 3, 4, 4, 6] as const;
  return { kind: 'LEGAL', batRuns: runs[randomInt(runs.length)]! };
}

// Caller holds the match lock until facts, projections and pending work all commit.
export async function recordDelivery(
  tx: Tx,
  match: Match,
  recordedAt: Date,
  outcome: Outcome,
) {
  const matchId = match.id;
  const seq = match.lastSeq + 1n;
  const game = await tx.game.findFirstOrThrow({
    where: { matchId, state: 'ACTIVE' },
  });
  const period = await tx.innings.findFirstOrThrow({
    where: { gameId: game.id, state: 'ACTIVE' },
    include: { striker: true },
  });
  if (!period.striker) throw new Error('Missing active striker');
  const { gameId, innings, side } = period;
  const over = Math.floor(period.legalBalls / 6) + 1;
  const overKey = { gameId_innings_over: { gameId, innings, over } };
  const current = await tx.over.findUniqueOrThrow({ where: overKey });
  const {
    facts,
    totals,
    legal,
    settled,
    endReason,
    result,
    strikerPosition,
    partnerPosition,
  } = applyDelivery(period, outcome);
  const runs = current.runs + facts.batRuns + facts.extras;
  const bucket = runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+';
  await tx.over.update({
    where: overKey,
    data: {
      firstSeq: current.firstSeq ?? seq,
      lastSeq: seq,
      runs,
      legalBalls: current.legalBalls + Number(legal),
      state: settled ? 'SETTLED' : 'STARTED',
      actualBucket: settled ? bucket : null,
    },
  });
  await tx.innings.update({
    where: { gameId_innings: { gameId, innings } },
    data: {
      ...totals,
      strikerPosition,
      partnerPosition,
      state: endReason ? 'CLOSED' : 'ACTIVE',
      endReason,
      endSeq: endReason ? seq : null,
    },
  });
  if (endReason) {
    await tx.over.updateMany({
      where: { gameId, innings, state: 'PENDING' },
      data: { state: 'VOID' },
    });
    if (result) {
      await tx.game.update({
        where: { id: gameId },
        data: { state: 'FINISHED', endedAt: recordedAt, result },
      });
      await startGame(tx, matchId, game.cycle + 1);
    } else {
      await tx.innings.update({
        where: { gameId_innings: { gameId, innings: 2 } },
        data: {
          state: 'ACTIVE',
          target: totals.runs + 1,
          strikerPosition: 1,
          partnerPosition: 2,
        },
      });
    }
  }

  const delivery = {
    matchId,
    gameId,
    innings,
    over,
    side,
    strikerPosition: period.striker.position,
    ...facts,
  };
  const afterJson = {
    type: 'ball',
    ...delivery,
    seq: Number(seq),
    cycle: game.cycle,
    strikerName: period.striker.displayName,
    recordedAt: recordedAt.toISOString(),
    legal,
    score: score(totals),
    endReason,
    result,
    active: await activeView(tx, matchId),
  };
  await tx.ball.create({ data: { ...delivery, seq, recordedAt, afterJson } });
  await tx.commentary.create({ data: { matchId, seq } });
  const events: Prisma.OutboxCreateManyInput[] = [
    {
      matchId,
      kind: 'ball',
      dedupeKey: `ball:${matchId}:${seq}`,
      payload: { matchId, seq: Number(seq) },
    },
  ];
  if (settled)
    events.push({
      matchId,
      kind: 'leaderboard',
      dedupeKey: `leaderboard:${matchId}:${seq}`,
      payload: { type: 'leaderboard', matchId, gameId, asOfSeq: Number(seq) },
    });
  await tx.outbox.createMany({ data: events });
  await tx.match.update({
    where: { id: matchId },
    data: { lastSeq: seq, nextDueAt: new Date(recordedAt.getTime() + 2500) },
  });
  return afterJson;
}

export function tick(db: PrismaClient, matchId: string) {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL lock_timeout = '1s'`;
    const [match] = await tx.$queryRaw<
      Match[]
    >`SELECT * FROM matches WHERE id = ${matchId} FOR UPDATE`;
    if (!match?.enabled) return null;
    const [clock] = await tx.$queryRaw<
      { now: Date }[]
    >`SELECT clock_timestamp() AS now`;
    const now = clock!.now;
    if (match.nextDueAt > now)
      return { matchId, lastSeq: Number(match.lastSeq), advanced: false };
    const frame = await recordDelivery(
      tx,
      match,
      now,
      await generateOutcome(tx, matchId),
    );
    return { matchId, lastSeq: frame.seq, advanced: true };
  });
}

export function startScheduler(db: PrismaClient) {
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  async function poll() {
    try {
      const due = await db.$queryRaw<
        { id: string }[]
      >`SELECT id FROM matches WHERE enabled AND "nextDueAt" <= now()`;
      for (const match of due) {
        if (stopped) return;
        await tick(db, match.id);
      }
    } catch {
      console.error('Match tick failed. Retrying from PostgreSQL.');
    }
    if (!stopped) timer = setTimeout(poll, 100);
  }
  void poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
