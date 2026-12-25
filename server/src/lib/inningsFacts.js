import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { oversString, runRate } from './scoring.js';

const human = (overIndex) => overIndex + 1; // over 0 is "over 1" to people

/**
 * The facts of one finished innings, from MongoDB. The innings summary may only use these, and
 * every number it writes must appear in them. null if the innings has no balls. `finished` is the
 * match as that innings ended; without it, the match as it is now.
 */
export async function buildInningsFacts(matchId, cycle, innings, finished = null) {
  const match = finished ?? (await Match.findById(matchId).lean());
  if (!match || !match.innings[innings - 1]) return null;
  const balls = await Ball.find({ matchId, cycle, innings }).sort({ seq: 1 }).lean();
  if (balls.length === 0) return null;

  const inn = match.innings[innings - 1];
  const s = inn.state;
  const extras = balls.reduce((sum, b) => sum + (b.extrasRuns ?? 0), 0);
  const fours = balls.filter((b) => b.batterRuns === 4).length;
  const sixes = balls.filter((b) => b.batterRuns === 6).length;

  // Batting: runs off the bat; balls faced exclude wides.
  const batters = new Map();
  for (const b of balls) {
    if (!b.batter) continue;
    const x = batters.get(b.batter) ?? { name: b.batter, runs: 0, balls: 0, fours: 0, sixes: 0 };
    x.runs += b.batterRuns ?? 0;
    if (b.extra !== 'wide') x.balls += 1;
    if (b.batterRuns === 4) x.fours += 1;
    if (b.batterRuns === 6) x.sixes += 1;
    batters.set(b.batter, x);
  }
  const topScorer =
    [...batters.values()].sort(
      (a, b) => b.runs - a.runs || a.balls - b.balls || a.name.localeCompare(b.name),
    )[0] ?? null;

  // Bowling: run-outs don't count for the bowler; byes and leg-byes aren't charged to them.
  const bowlers = new Map();
  for (const b of balls) {
    if (!b.bowler) continue;
    const x = bowlers.get(b.bowler) ?? { name: b.bowler, wickets: 0, runsConceded: 0, legal: 0 };
    if (b.wicket && b.dismissal !== 'runout') x.wickets += 1;
    if (b.extra !== 'bye' && b.extra !== 'legbye') x.runsConceded += b.runs;
    if (b.isLegal) x.legal += 1;
    bowlers.set(b.bowler, x);
  }
  const best = [...bowlers.values()].sort(
    (a, b) =>
      b.wickets - a.wickets || a.runsConceded - b.runsConceded || a.name.localeCompare(b.name),
  )[0];
  const bestBowler =
    best && best.wickets > 0
      ? {
          name: best.name,
          wickets: best.wickets,
          runsConceded: best.runsConceded,
          overs: oversString(best.legal),
        }
      : null;

  // Fall of wickets: the score and overs right after each wicket ball.
  const fallOfWickets = balls
    .filter((b) => b.wicket)
    .map((b) => ({
      wicket: b.scoreAfter.wickets,
      score: b.scoreAfter.runs,
      overs: b.scoreAfter.overs,
      batter: b.batter ?? null,
    }));

  // Best over: most runs, the earliest on a tie.
  const overs = new Map();
  for (const b of balls) {
    const o = overs.get(b.over) ?? {
      over: human(b.over),
      runs: 0,
      wickets: 0,
      bowler: b.bowler ?? null,
    };
    o.runs += b.runs;
    if (b.wicket) o.wickets += 1;
    overs.set(b.over, o);
  }
  const bestOver = [...overs.values()].sort((a, b) => b.runs - a.runs || a.over - b.over)[0];

  return {
    match: match.title,
    innings,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    total: {
      runs: s.runs,
      wickets: s.wickets,
      overs: oversString(s.legalBalls),
      runRate: runRate(s.runs, s.legalBalls),
      extras,
    },
    ...(s.target !== null && { target: s.target }),
    ...(innings === 2 && match.result && { result: match.result }),
    topScorer,
    bestBowler,
    boundaries: { fours, sixes, total: fours + sixes },
    fallOfWickets,
    bestOver,
  };
}
