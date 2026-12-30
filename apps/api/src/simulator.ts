import type { Outcome } from './scoring.js';

// SplitMix64 at a particular index. No mutable random state to lose on
// rollback, a process restart, or a different replica winning the match lock.
function draw(seed: number, seq: bigint) {
  const uint64 = (n: bigint) => BigInt.asUintN(64, n);
  let x = uint64(BigInt(seed) + seq * 0x9e3779b97f4a7c15n);
  x = uint64((x ^ (x >> 30n)) * 0xbf58476d1ce4e5b9n);
  x = uint64((x ^ (x >> 27n)) * 0x94d049bb133111ebn);
  return Number((x ^ (x >> 31n)) % 100n);
}

export function generateOutcome(
  seed: number,
  seq: bigint,
  consecutiveExtras = 0,
): Outcome {
  const roll = draw(seed, seq);
  if (consecutiveExtras < 2 && roll < 10)
    return { kind: roll < 5 ? 'WIDE' : 'NO_BALL', batRuns: 0 };
  if (roll >= 90) return { kind: 'WICKET', batRuns: 0 };
  if (roll < 30) return { kind: 'LEGAL', batRuns: 0 };
  if (roll < 50) return { kind: 'LEGAL', batRuns: 1 };
  if (roll < 63) return { kind: 'LEGAL', batRuns: 2 };
  if (roll < 67) return { kind: 'LEGAL', batRuns: 3 };
  if (roll < 82) return { kind: 'LEGAL', batRuns: 4 };
  return { kind: 'LEGAL', batRuns: 6 };
}
