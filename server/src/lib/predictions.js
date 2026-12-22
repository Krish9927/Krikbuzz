import { Ball } from '../models/Ball.js';
import { Prediction } from '../models/Prediction.js';
import { bucketFor, scorePrediction, POINTS_EXACT } from './scoring.js';
import { getHub } from '../realtime/hub.js';
import { displayName } from './users.js';
import { User } from '../models/User.js';
import { Match } from '../models/Match.js';

// Optional Redis copy of the totals (see redis/leaderboard.js). null = MongoDB only.
let store = null;
export const setLeaderboardStore = (next) => {
  store = next;
};
export const getLeaderboardStore = () => store;

export class PredictionError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Whether this over can still be bowled in the match's current cycle. Call it after the lock
 * check: an over that had balls is locked, so any other over in an ended innings never existed.
 */
function overExists(match, innings, over) {
  if (over >= match.maxOvers) return false;
  const inningsEnded = innings - 1 < match.currentInnings || match.status === 'completed';
  return !inningsEnded;
}

/** Creates a prediction for the match's current cycle. Throws PredictionError on rule breaks. */
export async function createPrediction({ match, userId, innings, over, bucket }) {
  const key = { matchId: match._id, cycle: match.cycle, innings, over };

  // Locked as soon as any ball of the over exists, including a wide or no-ball.
  if (await Ball.exists(key)) {
    throw new PredictionError(409, 'LOCKED', 'Predictions for this over are closed');
  }
  if (!overExists(match, innings, over)) {
    throw new PredictionError(400, 'NO_SUCH_OVER', 'This over does not exist in the match');
  }

  try {
    return await Prediction.create({ ...key, userId, bucket });
  } catch (err) {
    if (err.code === 11000) {
      throw new PredictionError(409, 'DUPLICATE', 'You already predicted this over');
    }
    throw err;
  }
}

/** True when this ball finishes its over: the 6th legal ball, or the innings ending mid-over. */
export function finishesOver(ball, inningsState) {
  return (ball.isLegal && ball.ballInOver === 6) || inningsState.complete;
}

/**
 * Scores every unscored prediction of one over. Idempotent: only predictions with
 * scoredAt = null are touched, so re-running it changes nothing. Over runs include extras.
 * Publishes a leaderboard event when at least one prediction was newly scored.
 * Returns the number of predictions scored by this call.
 */
export async function scoreOver({ matchId, cycle, innings, over }) {
  const key = { matchId, cycle, innings, over };
  const [agg] = await Ball.aggregate([
    { $match: key },
    { $group: { _id: null, runs: { $sum: '$runs' } } },
  ]);
  const overRuns = agg?.runs ?? 0;
  const actualBucket = bucketFor(overRuns);

  let scored = 0;
  const pending = await Prediction.find({ ...key, scoredAt: null }).lean();
  for (const p of pending) {
    const { modifiedCount } = await Prediction.updateOne(
      { _id: p._id, scoredAt: null },
      {
        $set: {
          overRuns,
          actualBucket,
          points: scorePrediction(p.bucket, actualBucket),
          scoredAt: new Date(),
        },
      },
    );
    scored += modifiedCount;
    if (modifiedCount && store) {
      const points = scorePrediction(p.bucket, actualBucket);
      await store
        .add(matchId, cycle, p.userId.toString(), points, points === POINTS_EXACT)
        .catch((err) => console.error(`[leaderboard] Redis add failed: ${err.message}`));
    }
  }

  if (scored > 0) {
    getHub().publish(
      matchId,
      JSON.stringify({
        type: 'leaderboard',
        over: { cycle, innings, over, overRuns, actualBucket },
        leaderboard: await leaderboard(matchId, cycle),
        serverTs: Date.now(),
      }),
    );
  }
  return scored;
}

export const LEADERBOARD_LIMIT = 100;

/**
 * Totals per user for one cycle of the match (the board starts fresh when the match restarts;
 * finished cycles keep their top 20 in their archive). Sorted by points, then exact hits, then
 * name. Equal points and exact hits share a rank (1, 2, 2, 4). Served from Redis when the store
 * has the cycle, otherwise aggregated from MongoDB.
 */
export async function leaderboard(matchId, cycle, limit = LEADERBOARD_LIMIT) {
  let rows = null;
  if (store) {
    rows = await store.top(matchId, cycle, limit).catch((err) => {
      console.error(`[leaderboard] Redis read failed, using MongoDB: ${err.message}`);
      return null;
    });
    if (rows) rows = await withNames(rows);
  }
  rows ??= await leaderboardTotals(matchId, cycle, limit);
  return ranked(rows);
}

/** Every user's totals for one cycle from MongoDB, best first ({ userId, name, points, exact, predictions }). */
export async function leaderboardTotals(matchId, cycle, limit = 0) {
  const pipeline = [
    { $match: { matchId, cycle, scoredAt: { $ne: null } } },
    {
      $group: {
        _id: '$userId',
        points: { $sum: '$points' },
        predictions: { $sum: 1 },
        exact: { $sum: { $cond: [{ $eq: ['$points', POINTS_EXACT] }, 1, 0] } },
      },
    },
    { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
    { $set: { name: { $ifNull: [{ $first: '$user.name' }, ''] } } },
    { $sort: { points: -1, exact: -1, name: 1, _id: 1 } },
  ];
  if (limit) pipeline.push({ $limit: limit });
  const rows = await Prediction.aggregate(pipeline);
  return rows.map((r) => ({
    userId: r._id.toString(),
    name: r.name,
    points: r.points,
    exact: r.exact,
    predictions: r.predictions,
  }));
}

/**
 * Rebuilds the Redis copy of one cycle's totals from MongoDB (the simulator leader calls it when
 * it takes over, and when a new cycle starts). Without a cycle, the match's current one.
 */
export async function rebuildLeaderboard(matchId, cycle) {
  if (!store) return;
  const c = cycle ?? (await Match.findById(matchId).select('cycle').lean())?.cycle;
  if (c === undefined) return;
  await store.rebuild(matchId, c, await leaderboardTotals(matchId, c));
}

async function withNames(rows) {
  const users = await User.find({ _id: { $in: rows.map((r) => r.userId) } })
    .select('name')
    .lean();
  const names = new Map(users.map((u) => [u._id.toString(), u.name ?? '']));
  return rows
    .map((r) => ({ ...r, name: names.get(r.userId) ?? '' }))
    .sort(
      (a, b) =>
        b.points - a.points ||
        b.exact - a.exact ||
        a.name.localeCompare(b.name) ||
        a.userId.localeCompare(b.userId),
    );
}

function ranked(rows) {
  let rank = 0;
  return rows.map((r, i) => {
    const prev = rows[i - 1];
    if (!prev || prev.points !== r.points || prev.exact !== r.exact) rank = i + 1;
    return {
      rank,
      userId: r.userId,
      name: displayName({ _id: r.userId, name: r.name }), // never expose emails
      points: r.points,
      exact: r.exact,
      predictions: r.predictions,
    };
  });
}

/** The JSON shape of a prediction. */
export function predictionJson(p) {
  return {
    id: p._id.toString(),
    matchId: p.matchId,
    cycle: p.cycle,
    innings: p.innings,
    over: p.over,
    bucket: p.bucket,
    overRuns: p.overRuns,
    actualBucket: p.actualBucket,
    points: p.points,
    scoredAt: p.scoredAt,
  };
}
