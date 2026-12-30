import type { PrismaClient } from './generated/prisma/client.js';

export function parseCursor(value: unknown) {
  if (value === undefined) return 0n;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const cursor = Number(value);
  return Number.isSafeInteger(cursor) ? BigInt(cursor) : null;
}

// History is append-only. Hold the upper bound fixed without keeping a
// transaction or a database connection open while waiting on a slow reader.
export async function* historyPages(
  db: PrismaClient,
  matchId: string,
  since: bigint,
  through: bigint,
) {
  let cursor = since;
  while (cursor < through) {
    const rows = await db.ball.findMany({
      where: { matchId, seq: { gt: cursor, lte: through } },
      select: { seq: true, afterJson: true },
      orderBy: { seq: 'asc' },
      take: 64,
    });
    if (!rows.length) throw new Error('Missing ball history');
    for (const row of rows) {
      if (row.seq !== cursor + 1n)
        throw new Error('Noncontiguous ball history');
      cursor = row.seq;
    }
    yield rows.map((row) => row.afterJson);
  }
}

export async function* historyJson(
  db: PrismaClient,
  matchId: string,
  since: bigint,
  through: bigint,
) {
  if (since === through) {
    yield '{"balls":[]}';
    return;
  }
  let prefix = '{"balls":[';
  for await (const page of historyPages(db, matchId, since, through)) {
    yield prefix + page.map((frame) => JSON.stringify(frame)).join(',');
    prefix = ',';
  }
  yield ']}';
}
