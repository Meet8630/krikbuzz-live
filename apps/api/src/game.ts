import type { Prisma } from './generated/prisma/client.js';
import { openingInnings } from './scoring.js';

const squads = [
  {
    side: 'A',
    teamName: 'Amber',
    players: [
      'A. Rao',
      'M. Das',
      'V. Singh',
      'R. Jain',
      'G. Sen',
      'N. Kapoor',
      'K. Shah',
      'P. Dev',
      'S. Lal',
      'T. Roy',
      'D. Ali',
    ],
  },
  {
    side: 'B',
    teamName: 'Blue',
    players: [
      'B. Khan',
      'S. Patel',
      'A. Verma',
      'D. Kumar',
      'R. Bose',
      'P. Reddy',
      'J. Dutt',
      'H. Malik',
      'V. Bhat',
      'F. Gill',
      'T. Soni',
    ],
  },
];

export async function startGame(
  tx: Prisma.TransactionClient,
  matchId: string,
  cycle: number,
) {
  const { id: gameId } = await tx.game.create({ data: { matchId, cycle } });
  await tx.side.createMany({
    data: squads.map(({ side, teamName }) => ({ gameId, side, teamName })),
  });
  await tx.player.createMany({
    data: squads.flatMap(({ side, players }) =>
      players.map((displayName, index) => ({
        gameId,
        side,
        position: index + 1,
        displayName,
      })),
    ),
  });
  await tx.innings.createMany({
    data: [
      {
        gameId,
        innings: 1,
        side: 'A',
        state: 'ACTIVE',
        ...openingInnings(),
      },
      { gameId, innings: 2, side: 'B', state: 'WAITING' },
    ],
  });
  await tx.over.createMany({
    data: [1, 2].flatMap((innings) =>
      Array.from({ length: 5 }, (_, index) => ({
        gameId,
        innings,
        over: index + 1,
      })),
    ),
  });
  return gameId;
}
