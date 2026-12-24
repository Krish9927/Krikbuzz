// Over prediction markets, as the server defines them (server/src/lib/markets.js; a test keeps
// the two in step). Points per right pick; a wrong pick scores 0.

export const MARKETS = [
  {
    key: 'wicket',
    label: 'Wicket',
    question: 'Will a wicket fall?',
    options: ['yes', 'no'],
    points: { yes: 5, no: 2 },
  },
  {
    key: 'sixes',
    label: 'Sixes',
    question: 'How many sixes?',
    options: ['0', '1', '2+'],
    points: { 0: 2, 1: 6, '2+': 25 },
  },
  {
    key: 'fours',
    label: 'Fours',
    question: 'How many fours?',
    options: ['0', '1', '2+'],
    points: { 0: 3, 1: 4, '2+': 10 },
  },
  {
    key: 'singles',
    label: 'Singles',
    question: 'How many singles?',
    options: ['0-1', '2-3', '4+'],
    points: { '0-1': 4, '2-3': 3, '4+': 15 },
  },
  {
    key: 'doubles',
    label: 'Doubles',
    question: 'How many twos or threes?',
    options: ['0', '1', '2+'],
    points: { 0: 3, 1: 4, '2+': 14 },
  },
  {
    key: 'extras',
    label: 'Extras',
    question: 'How many extras (wides, no-balls, byes)?',
    options: ['0', '1', '2+'],
    points: { 0: 2, 1: 5, '2+': 18 },
  },
];

export const optionLabel = (option) => (option === 'yes' ? 'Yes' : option === 'no' ? 'No' : option);

/** My points per picked market for an over's results: { market: points }. */
export function marketPoints(markets = {}, results = {}) {
  const out = {};
  for (const m of MARKETS) {
    const pick = markets[m.key];
    if (pick == null || results[m.key] == null) continue;
    out[m.key] = pick === results[m.key] ? m.points[pick] : 0;
  }
  return out;
}
