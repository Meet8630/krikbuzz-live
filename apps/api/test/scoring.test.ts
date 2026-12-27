import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDelivery, score, type Outcome } from '../src/scoring.js';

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
