// Over prediction markets besides the runs range: wicket, sixes, fours, singles, doubles and
// extras. Pure. Points follow how often each outcome happens in the simulator (about 6,000
// simulated overs), so every option is worth about 1.5 points on average: a wicket falls in
// about 30% of overs (5 pts), two sixes in about 5% (25 pts).

const band = (n, max, top) => (n >= max ? top : String(n));

export const MARKETS = {
  wicket: {
    label: 'Wicket',
    question: 'Will a wicket fall?',
    options: ['yes', 'no'],
    points: { yes: 5, no: 2 },
    actual: (s) => (s.wickets > 0 ? 'yes' : 'no'),
  },
  sixes: {
    label: 'Sixes',
    question: 'How many sixes?',
    options: ['0', '1', '2+'],
    points: { 0: 2, 1: 6, '2+': 25 },
    actual: (s) => band(s.sixes, 2, '2+'),
  },
  fours: {
    label: 'Fours',
    question: 'How many fours?',
    options: ['0', '1', '2+'],
    points: { 0: 3, 1: 4, '2+': 10 },
    actual: (s) => band(s.fours, 2, '2+'),
  },
  singles: {
    label: 'Singles',
    question: 'How many singles?',
    options: ['0-1', '2-3', '4+'],
    points: { '0-1': 4, '2-3': 3, '4+': 15 },
    actual: (s) => (s.singles <= 1 ? '0-1' : s.singles <= 3 ? '2-3' : '4+'),
  },
  doubles: {
    label: 'Doubles',
    question: 'How many twos or threes?',
    options: ['0', '1', '2+'],
    points: { 0: 3, 1: 4, '2+': 14 },
    actual: (s) => band(s.doubles, 2, '2+'),
  },
  extras: {
    label: 'Extras',
    question: 'How many extras (wides, no-balls, byes)?',
    options: ['0', '1', '2+'],
    points: { 0: 2, 1: 5, '2+': 18 },
    actual: (s) => band(s.extras, 2, '2+'),
  },
};

export const MARKET_KEYS = Object.keys(MARKETS);

/** What happened in one over, from its balls. */
export function overStats(balls) {
  const s = { runs: 0, wickets: 0, sixes: 0, fours: 0, singles: 0, doubles: 0, extras: 0 };
  for (const b of balls) {
    s.runs += b.runs;
    if (b.wicket) s.wickets += 1;
    const offBat = b.extra === null || b.extra === 'noball';
    if (offBat && b.batterRuns === 6) s.sixes += 1;
    if (offBat && b.batterRuns === 4) s.fours += 1;
    if (b.extra === null && b.runs === 1) s.singles += 1;
    if (b.extra === null && (b.runs === 2 || b.runs === 3)) s.doubles += 1;
    if (b.extra !== null) s.extras += 1;
  }
  return s;
}

/** The winning option of every market for these stats. */
export const marketResults = (stats) =>
  Object.fromEntries(MARKET_KEYS.map((k) => [k, MARKETS[k].actual(stats)]));

/** Points per picked market ({ market: points }), 0 for a wrong pick. */
export function scorePicks(picks = {}, results) {
  const out = {};
  for (const k of MARKET_KEYS) {
    const pick = picks?.[k];
    if (pick == null) continue;
    out[k] = pick === results[k] ? MARKETS[k].points[pick] : 0;
  }
  return out;
}
