import { overs, rate } from './scoring.js';

type Player = { side: string; position: number; displayName: string };
type Ball = {
  side: string;
  strikerPosition: number;
  over: number;
  kind: string;
  batRuns: number;
  extras: number;
  wicket: boolean;
};

// Input is one game's immutable roster and facts. The five bowlers each
// deliver one over, in reverse batting order, including its extra deliveries.
export function playerStatistics(
  players: readonly Player[],
  balls: readonly Ball[],
) {
  return players.map((player) => {
    const batting = { runs: 0, ballsFaced: 0, fours: 0, sixes: 0, out: false };
    const bowling = {
      runs: 0,
      legalBalls: 0,
      wickets: 0,
      wides: 0,
      noBalls: 0,
    };
    for (const ball of balls) {
      if (player.side === ball.side) {
        if (player.position !== ball.strikerPosition) continue;
        batting.runs += ball.batRuns;
        if (ball.kind !== 'WIDE') batting.ballsFaced++;
        if (ball.batRuns === 4) batting.fours++;
        if (ball.batRuns === 6) batting.sixes++;
        if (ball.wicket) batting.out = true;
      } else if (player.position === 12 - ball.over) {
        bowling.runs += ball.batRuns + ball.extras;
        if (ball.kind === 'WIDE') bowling.wides++;
        else if (ball.kind === 'NO_BALL') bowling.noBalls++;
        else bowling.legalBalls++;
        if (ball.wicket) bowling.wickets++;
      }
    }
    return {
      ...player,
      batting: {
        ...batting,
        strikeRate: rate(batting.runs, batting.ballsFaced, 100),
      },
      bowling: {
        ...bowling,
        overs: overs(bowling.legalBalls),
        economy: rate(bowling.runs, bowling.legalBalls, 6),
      },
    };
  });
}
