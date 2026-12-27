import type { Innings } from './generated/prisma/client.js';

export type Outcome =
  | { kind: 'LEGAL'; batRuns: 0 | 1 | 2 | 3 | 4 | 6 }
  | { kind: 'WICKET' | 'WIDE' | 'NO_BALL'; batRuns: 0 };

type Totals = Pick<Innings, 'runs' | 'wickets' | 'legalBalls'>;

export function score({ runs, wickets, legalBalls }: Totals) {
  return {
    runs,
    wickets,
    legalBalls,
    overs: Math.floor(legalBalls / 6) + '.' + (legalBalls % 6),
    runRate: legalBalls ? Math.round((runs * 600) / legalBalls) / 100 : 0,
  };
}

export function applyDelivery(
  before: Totals &
    Pick<Innings, 'strikerPosition' | 'partnerPosition' | 'target'>,
  outcome: Outcome,
) {
  const { kind, batRuns } = outcome;
  const wicket = kind === 'WICKET';
  const legal = kind === 'LEGAL' || wicket;
  const extras = legal ? 0 : 1;
  const runs = before.runs + batRuns + extras;
  const wickets = before.wickets + Number(wicket);
  const legalBalls = before.legalBalls + Number(legal);
  const target = before.target;
  let endReason = null;
  if (target !== null && runs >= target) endReason = 'TARGET_REACHED';
  else if (wickets === 10) endReason = 'ALL_OUT';
  else if (legalBalls === 30) endReason = 'OVERS_COMPLETE';

  const overComplete = legal && legalBalls % 6 === 0;
  let strikerPosition = wicket ? wickets + 2 : before.strikerPosition;
  let partnerPosition = before.partnerPosition;
  if ((batRuns % 2 === 1) !== overComplete) {
    [strikerPosition, partnerPosition] = [partnerPosition, strikerPosition];
  }
  let result = null;
  if (endReason) {
    strikerPosition = partnerPosition = null;
    if (target !== null)
      result = runs >= target ? 'B' : runs === target - 1 ? 'TIE' : 'A';
  }
  return {
    facts: { kind, batRuns, wicket, extras },
    totals: { runs, wickets, legalBalls },
    strikerPosition,
    partnerPosition,
    legal,
    settled: overComplete || !!endReason,
    endReason,
    result,
  };
}
