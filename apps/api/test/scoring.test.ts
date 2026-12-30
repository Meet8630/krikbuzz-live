import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateOutcome } from '../src/simulator.js';
import { playerStatistics } from '../src/statistics.js';
import {
  applyDelivery,
  score,
  openingInnings,
  type Outcome,
} from '../src/scoring.js';

const initial = {
  runs: 0,
  wickets: 0,
  legalBalls: 0,
  strikerPosition: 1,
  partnerPosition: 2,
  target: null,
};

test('extras, singles, wickets and over boundaries update score and strike in order', () => {
  const outcomes: Outcome[] = [
    { kind: 'WIDE', batRuns: 0 },
    { kind: 'NO_BALL', batRuns: 0 },
    { kind: 'LEGAL', batRuns: 4 },
    { kind: 'LEGAL', batRuns: 1 },
    { kind: 'LEGAL', batRuns: 0 },
    { kind: 'WICKET', batRuns: 0 },
    { kind: 'LEGAL', batRuns: 0 },
    { kind: 'LEGAL', batRuns: 0 },
  ];
  let state = initial;
  const strikers = [];
  for (const [index, outcome] of outcomes.entries()) {
    strikers.push(state.strikerPosition);
    const next = applyDelivery(state, outcome);
    assert.equal(next.settled, index === 7);
    if (index === 0) assert.equal(score(next.totals).runRate, 0);
    state = {
      ...next.totals,
      strikerPosition: next.strikerPosition!,
      partnerPosition: next.partnerPosition!,
      target: null,
    };
  }
  assert.deepEqual(strikers, [1, 1, 1, 1, 2, 2, 3, 3]);
  assert.equal(state.strikerPosition, 1);
  assert.deepEqual(score(state), {
    runs: 7,
    wickets: 1,
    legalBalls: 6,
    overs: '1.0',
    runRate: 7,
  });
  assert.deepEqual(score({ ...state, runs: 25, legalBalls: 20 }), {
    runs: 25,
    wickets: 1,
    legalBalls: 20,
    overs: '3.2',
    runRate: 7.5,
  });
});

test('target, all out and exhausted overs have deterministic precedence', () => {
  const before = {
    ...initial,
    legalBalls: 29,
    wickets: 9,
    runs: 15,
    target: 16,
  };
  const win = applyDelivery(before, { kind: 'LEGAL', batRuns: 1 });
  assert.equal(win.endReason, 'TARGET_REACHED');
  assert.equal(win.result, 'B');
  const tie = applyDelivery(before, { kind: 'WICKET', batRuns: 0 });
  assert.equal(tie.endReason, 'ALL_OUT');
  assert.equal(tie.result, 'TIE');
  const loss = applyDelivery(
    { ...before, target: 17 },
    { kind: 'LEGAL', batRuns: 0 },
  );
  assert.equal(loss.endReason, 'OVERS_COMPLETE');
  assert.equal(loss.result, 'A');
});

test('all supported bat scores preserve the input, odd runs and the sixth ball each swap ends', () => {
  for (const batRuns of [0, 1, 2, 3, 4, 6] as const) {
    for (const legalBalls of [4, 5, 6]) {
      const before = Object.freeze({ ...initial, legalBalls });
      const ball = applyDelivery(before, { kind: 'LEGAL', batRuns });
      assert.equal(ball.totals.runs, batRuns);
      assert.equal(ball.facts.extras, 0);
      assert.equal(ball.totals.legalBalls, legalBalls + 1);
      assert.equal(ball.over, legalBalls === 6 ? 2 : 1);
      assert.equal(ball.settled, legalBalls === 5);
      const swap = legalBalls === 5 ? batRuns % 2 === 0 : batRuns % 2 === 1;
      assert.deepEqual(
        [ball.next.strikerPosition, ball.next.partnerPosition],
        swap ? [2, 1] : [1, 2],
      );
    }
  }
  const sixth = applyDelivery(
    { ...initial, legalBalls: 5 },
    { kind: 'WICKET', batRuns: 0 },
  );
  assert.deepEqual(
    [sixth.next.strikerPosition, sixth.next.partnerPosition],
    [2, 3],
  );
  assert.equal(score({ runs: 1, wickets: 0, legalBalls: 7 }).runRate, 0.86);
});

test('extra deliveries neither complete the over nor rotate strike, but can win the chase', () => {
  for (const kind of ['NO_BALL', 'WIDE'] as const) {
    const extra = { kind, batRuns: 0 } as const;
    for (const legalBalls of [0, 5, 6, 29]) {
      const before = { ...initial, legalBalls };
      const ball = applyDelivery(before, extra);
      assert.deepEqual(ball.next, { ...before, runs: 1 });
      assert.equal(ball.settled, false);
      assert.equal(ball.legal, false);
      assert.equal(ball.facts.wicket, false);
      const win = applyDelivery({ ...before, target: 1 }, extra);
      assert.equal(win.result, 'B');
      assert.equal(win.endReason, 'TARGET_REACHED');
      assert.equal(win.settled, true);
      assert.deepEqual(win.next, initial);
    }
  }
});

test('illegal combinations and deliveries after closure fail before scoring', () => {
  for (const outcome of [
    { kind: 'WIDE', batRuns: 1 },
    { kind: 'NO_BALL', batRuns: 4 },
    { kind: 'WICKET', batRuns: 1 },
    { kind: 'LEGAL', batRuns: 5 },
    { kind: 'LEGAL', batRuns: -1 },
    { kind: 'UNKNOWN', batRuns: 0 },
  ])
    assert.throws(() => applyDelivery(initial, outcome as Outcome), RangeError);
  for (const closed of [
    { legalBalls: 30 },
    { wickets: 10 },
    { target: 3, runs: 3 },
    { strikerPosition: null },
  ]) {
    assert.throws(
      () =>
        applyDelivery({ ...initial, ...closed }, { kind: 'LEGAL', batRuns: 1 }),
      RangeError,
    );
  }
});

test('five overs set the target, a boundary can overshoot it, and a tenth wicket closes early', () => {
  let state: Parameters<typeof applyDelivery>[0] = initial;
  for (let i = 1; i <= 30; i++) {
    const ball = applyDelivery(state, { kind: 'LEGAL', batRuns: 1 });
    assert.equal(ball.endReason, i === 30 ? 'OVERS_COMPLETE' : null);
    assert.equal(ball.result, null);
    assert.equal(ball.settled, i % 6 === 0);
    state = ball.next;
  }
  assert.deepEqual(state, { ...initial, target: 31 });
  for (let i = 0; i < 5; i++)
    state = applyDelivery(state, { kind: 'LEGAL', batRuns: 6 }).next;
  const win = applyDelivery(state, { kind: 'LEGAL', batRuns: 4 });
  assert.equal(win.totals.runs, 34);
  assert.equal(win.result, 'B');
  assert.deepEqual(win.next, initial);
  state = win.next;
  const dismissed = new Set();
  for (let i = 1; i <= 10; i++) {
    dismissed.add(state.strikerPosition);
    const ball = applyDelivery(state, { kind: 'WICKET', batRuns: 0 });
    assert.equal(ball.totals.wickets, i);
    assert.equal(ball.endReason, i === 10 ? 'ALL_OUT' : null);
    assert.equal(ball.strikerPosition === null, i === 10);
    state = ball.next;
  }
  assert.equal(dismissed.size, 10);
  assert.deepEqual(state, { ...initial, target: 1 });
});

test('batting and bowling figures separate identities, legal balls, extras, boundaries and wickets', () => {
  const players = [
    { side: 'A', position: 1, displayName: 'Sam' },
    { side: 'B', position: 11, displayName: 'Sam' },
    { side: 'B', position: 10, displayName: 'Lee' },
  ];
  const outcomes: Outcome[] = [
    { kind: 'WIDE', batRuns: 0 },
    { kind: 'NO_BALL', batRuns: 0 },
    { kind: 'LEGAL', batRuns: 6 },
    { kind: 'LEGAL', batRuns: 4 },
    { kind: 'WICKET', batRuns: 0 },
  ];
  const balls = outcomes.map((outcome) => ({
    side: 'A',
    over: 1,
    strikerPosition: 1,
    ...applyDelivery(initial, outcome).facts,
  }));
  const [batter, bowler, unused] = playerStatistics(players, balls);
  assert.deepEqual(batter!.batting, {
    runs: 10,
    ballsFaced: 4,
    fours: 1,
    sixes: 1,
    strikeRate: 250,
    out: true,
  });
  assert.deepEqual(bowler!.bowling, {
    runs: 12,
    legalBalls: 3,
    overs: '0.3',
    wickets: 1,
    wides: 1,
    noBalls: 1,
    economy: 24,
  });
  assert.equal(unused!.bowling.economy, 0);
  assert.equal(bowler!.batting.strikeRate, 0);
});

test('seed and cursor reproduce draws, including after two consecutive extras', () => {
  const stream = (seed: number) =>
    Array.from({ length: 10 }, (_, i) => {
      const ball = generateOutcome(seed, BigInt(i + 1));
      return ball.kind === 'LEGAL' ? ball.batRuns : ball.kind;
    });
  assert.deepEqual(stream(42), [
    0,
    'WICKET',
    2,
    3,
    2,
    2,
    0,
    'NO_BALL',
    'NO_BALL',
    4,
  ]);
  assert.notDeepEqual(stream(42), stream(43));
  assert.equal(generateOutcome(42, 8n, 2).kind, 'LEGAL');
  let state: Parameters<typeof applyDelivery>[0] = openingInnings();
  let extras = 0;
  let games = 0;
  const kinds = new Set();
  for (let i = 1n; i <= 10000n; i++) {
    const outcome = generateOutcome(0, i, extras);
    kinds.add(outcome.kind);
    const step = applyDelivery(state, outcome);
    extras = step.legal ? 0 : extras + 1;
    assert.ok(extras <= 2);
    assert.ok(step.over >= 1 && step.over <= 5);
    assert.ok(
      step.next.strikerPosition! >= 1 && step.next.strikerPosition! <= 11,
    );
    assert.notEqual(step.next.strikerPosition, step.next.partnerPosition);
    if (step.result) games++;
    state = step.next;
  }
  assert.equal(kinds.size, 4);
  assert.ok(games >= 55);
});
