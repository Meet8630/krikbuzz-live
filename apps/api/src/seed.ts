import { startGame } from './game.js';
import type { PrismaClient } from './generated/prisma/client.js';

export class SeedError extends Error {}

export async function seed(db: PrismaClient) {
  await db.$transaction(async (tx) => {
    // The unique insert serializes simultaneous first runs. Never reset a live channel.
    const created = await tx.match.createMany({
      data: [{ id: 'demo' }],
      skipDuplicates: true,
    });
    if (created.count) await startGame(tx, 'demo', 1);
  });
}
