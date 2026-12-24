// Weighted delivery outcomes, roughly T20-like. Weights add up to 100.
export const OUTCOMES = [
  { weight: 32, outcome: { runs: 0 } },
  { weight: 30, outcome: { runs: 1 } },
  { weight: 8, outcome: { runs: 2 } },
  { weight: 1, outcome: { runs: 3 } },
  { weight: 10, outcome: { runs: 4 } },
  { weight: 5, outcome: { runs: 6 } },
  { weight: 5, outcome: { runs: 0, wicket: true } },
  { weight: 4, outcome: { runs: 0, extra: 'wide' } },
  { weight: 1, outcome: { runs: 1, extra: 'noball' } },
  { weight: 2, outcome: { runs: 1, extra: 'bye' } },
  { weight: 2, outcome: { runs: 1, extra: 'legbye' } },
];

const TOTAL = OUTCOMES.reduce((sum, o) => sum + o.weight, 0);

/** Picks an outcome using a number in [0, 1). */
export function pickOutcome(random) {
  let r = random * TOTAL;
  for (const o of OUTCOMES) {
    if (r < o.weight) return { ...o.outcome };
    r -= o.weight;
  }
  return { ...OUTCOMES[0].outcome };
}
