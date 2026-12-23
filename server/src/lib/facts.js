import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { oversString, runRate } from './scoring.js';

const overs = (legalBalls) => oversString(legalBalls);
const human = (overIndex) => overIndex + 1; // over 0 is "over 1" to people

/** Ball symbols for an over summary: "1 4 . W wd 6". */
function symbol(b) {
  if (b.wicket) return 'W';
  if (b.extra === 'wide') return b.runs > 1 ? `${b.runs}wd` : 'wd';
  if (b.extra === 'noball') return `${b.runs}nb`;
  if (b.extra === 'bye') return `${b.runs}b`;
  if (b.extra === 'legbye') return `${b.runs}lb`;
  return b.runs === 0 ? '.' : String(b.runs);
}

/**
 * Everything "Ask the match" may talk about, computed from MongoDB for the match's current
 * cycle. Every number an answer may contain is in here.
 */
export async function buildFacts(matchId) {
  const match = await Match.findById(matchId).lean();
  if (!match) return null;
  const key = { matchId, cycle: match.cycle };

  const [batting, bowling, boundaries, lastBall] = await Promise.all([
    Ball.aggregate([
      { $match: { ...key, batter: { $ne: null } } },
      {
        $group: {
          _id: '$batter',
          runs: { $sum: '$batterRuns' },
          balls: { $sum: { $cond: [{ $eq: ['$extra', 'wide'] }, 0, 1] } }, // wides aren't faced
          fours: { $sum: { $cond: [{ $eq: ['$batterRuns', 4] }, 1, 0] } },
          sixes: { $sum: { $cond: [{ $eq: ['$batterRuns', 6] }, 1, 0] } },
        },
      },
      { $sort: { runs: -1, balls: 1, _id: 1 } },
      { $limit: 1 },
    ]),
    Ball.aggregate([
      { $match: { ...key, bowler: { $ne: null } } },
      {
        $group: {
          _id: '$bowler',
          // Run-outs are not the bowler's.
          wickets: {
            $sum: { $cond: [{ $and: ['$wicket', { $ne: ['$dismissal', 'runout'] }] }, 1, 0] },
          },
          // Byes and leg-byes are not charged to the bowler.
          runsConceded: {
            $sum: { $cond: [{ $in: ['$extra', ['bye', 'legbye']] }, 0, '$runs'] },
          },
          legalBalls: { $sum: { $cond: ['$isLegal', 1, 0] } },
        },
      },
      { $sort: { wickets: -1, runsConceded: 1, _id: 1 } },
      { $limit: 1 },
    ]),
    Ball.aggregate([
      { $match: key },
      {
        $group: {
          _id: null,
          fours: { $sum: { $cond: [{ $eq: ['$batterRuns', 4] }, 1, 0] } },
          sixes: { $sum: { $cond: [{ $eq: ['$batterRuns', 6] }, 1, 0] } },
          extras: { $sum: '$extrasRuns' },
        },
      },
    ]),
    Ball.findOne(key).sort({ seq: -1 }).lean(),
  ]);

  // Last COMPLETED over: the latest over that has its 6th legal ball.
  let lastOver = null;
  const sixth = await Ball.findOne({ ...key, isLegal: true, ballInOver: 6 })
    .sort({ seq: -1 })
    .lean();
  if (sixth) {
    const balls = await Ball.find({ ...key, innings: sixth.innings, over: sixth.over })
      .sort({ seq: 1 })
      .lean();
    lastOver = {
      innings: sixth.innings,
      over: human(sixth.over),
      runs: balls.reduce((sum, b) => sum + b.runs, 0),
      wickets: balls.filter((b) => b.wicket).length,
      bowler: sixth.bowler ?? null,
      balls: balls.map(symbol).join(' '),
    };
  }

  const innings = match.innings.map((inn, i) => ({
    innings: i + 1,
    battingTeam: inn.battingTeam,
    runs: inn.state.runs,
    wickets: inn.state.wickets,
    overs: overs(inn.state.legalBalls),
    runRate: runRate(inn.state.runs, inn.state.legalBalls),
    ...(inn.state.target !== null && { target: inn.state.target }),
    complete: inn.state.complete,
  }));

  const now = match.innings[match.currentInnings];
  const s = now.state;
  const current = {
    innings: match.currentInnings + 1,
    battingTeam: now.battingTeam,
    bowlingTeam: now.bowlingTeam,
    runs: s.runs,
    wickets: s.wickets,
    overs: overs(s.legalBalls),
    runRate: runRate(s.runs, s.legalBalls),
  };
  if (s.target !== null && !s.complete) {
    const ballsLeft = s.maxOvers * 6 - s.legalBalls;
    current.target = s.target;
    current.runsNeeded = Math.max(0, s.target - s.runs);
    current.ballsLeft = ballsLeft;
    current.requiredRunRate = runRate(current.runsNeeded, ballsLeft);
  }

  const top = batting[0];
  const best = bowling[0];
  const totals = boundaries[0] ?? { fours: 0, sixes: 0, extras: 0 };

  return {
    match: match.title,
    teams: match.teams,
    status: match.status,
    result: match.result,
    maxOvers: match.maxOvers,
    current,
    innings,
    topScorer: top
      ? { name: top._id, runs: top.runs, balls: top.balls, fours: top.fours, sixes: top.sixes }
      : null,
    topWicketTaker:
      best && best.wickets > 0
        ? {
            name: best._id,
            wickets: best.wickets,
            runsConceded: best.runsConceded,
            overs: overs(best.legalBalls),
          }
        : null,
    boundaries: {
      fours: totals.fours,
      sixes: totals.sixes,
      total: totals.fours + totals.sixes,
    },
    extras: totals.extras,
    lastOver,
    lastBall: lastBall
      ? {
          innings: lastBall.innings,
          label: lastBall.label,
          runs: lastBall.runs,
          wicket: lastBall.wicket,
          batter: lastBall.batter ?? null,
          bowler: lastBall.bowler ?? null,
        }
      : null,
  };
}
