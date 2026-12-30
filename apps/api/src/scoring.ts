const batValues = [0, 1, 2, 3, 4, 6] as const;
export type Outcome =
  | { kind: 'LEGAL'; batRuns: (typeof batValues)[number] }
  | { kind: 'WICKET' | 'WIDE' | 'NO_BALL'; batRuns: 0 };

type Totals = { runs: number; wickets: number; legalBalls: number };
type InningsState = Totals & {
  strikerPosition: number | null;
  partnerPosition: number | null;
  target: number | null;
};

export function openingInnings(target: number | null = null) {
  return {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    strikerPosition: 1,
    partnerPosition: 2,
    target,
  };
}

export function overs(legalBalls: number) {
  return Math.floor(legalBalls / 6) + '.' + (legalBalls % 6);
}

export function rate(runs: number, balls: number, per: number) {
  return balls ? Math.round((runs * per * 100) / balls) / 100 : 0;
}

export function score({ runs, wickets, legalBalls }: Totals) {
  return {
    runs,
    wickets,
    legalBalls,
    overs: overs(legalBalls),
    runRate: rate(runs, legalBalls, 6),
  };
}

function deliveryFacts({ kind, batRuns }: Outcome) {
  if (
    kind === 'LEGAL'
      ? !batValues.includes(batRuns)
      : !['WIDE', 'NO_BALL', 'WICKET'].includes(kind) || batRuns !== 0
  )
    throw new RangeError('Invalid delivery');
  const wicket = kind === 'WICKET';
  const extras = kind === 'LEGAL' || wicket ? 0 : 1;
  return { kind, batRuns, wicket, extras };
}

export function applyDelivery(before: InningsState, outcome: Outcome) {
  const { target } = before;
  if (
    before.strikerPosition === null ||
    before.partnerPosition === null ||
    before.legalBalls >= 30 ||
    before.wickets >= 10 ||
    (target !== null && before.runs >= target)
  )
    throw new RangeError('Innings is not playable');

  const facts = deliveryFacts(outcome);
  const { wicket, batRuns, extras } = facts;
  const legal = extras === 0;
  const runs = before.runs + batRuns + extras;
  const wickets = before.wickets + Number(wicket);
  const legalBalls = before.legalBalls + Number(legal);
  let endReason = null;
  if (target !== null && runs >= target) endReason = 'TARGET_REACHED';
  else if (wickets === 10) endReason = 'ALL_OUT';
  else if (legalBalls === 30) endReason = 'OVERS_COMPLETE';

  const overComplete = legal && legalBalls % 6 === 0;
  let strikerPosition: number | null = before.strikerPosition;
  let partnerPosition: number | null = before.partnerPosition;
  let result = null;
  if (endReason) {
    strikerPosition = partnerPosition = null;
    if (target !== null)
      result = runs >= target ? 'B' : runs === target - 1 ? 'TIE' : 'A';
  } else {
    if (wicket) strikerPosition = wickets + 2;
    if ((batRuns % 2 === 1) !== overComplete)
      [strikerPosition, partnerPosition] = [partnerPosition, strikerPosition];
  }
  const totals = { runs, wickets, legalBalls };
  const next = endReason
    ? openingInnings(target === null ? runs + 1 : null)
    : { ...totals, strikerPosition, partnerPosition, target };
  return {
    facts,
    totals,
    strikerPosition,
    partnerPosition,
    next,
    over: Math.floor(before.legalBalls / 6) + 1,
    legal,
    settled: overComplete || !!endReason,
    endReason,
    result,
  };
}
