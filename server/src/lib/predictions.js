import { Ball } from '../models/Ball.js';
import { Prediction } from '../models/Prediction.js';
import { bucketFor, scorePrediction, POINTS_EXACT } from './scoring.js';
import { getHub } from '../realtime/hub.js';
import { displayName } from './users.js';
import { User } from '../models/User.js';
import { Match } from '../models/Match.js';
import { MARKET_KEYS, marketResults, overStats, scorePicks } from './markets.js';
import { badgeOf } from './badges.js';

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

/**
 * Creates or adds to a fan's prediction for one over of the match's current cycle: the runs
 * range and/or market picks. Each pick can be made once; a market already picked (or the runs
 * range twice) is a DUPLICATE. Throws PredictionError on rule breaks.
 */
export async function createPrediction({
  match,
  userId,
  innings,
  over,
  bucket = null,
  picks = {},
}) {
  const key = { matchId: match._id, cycle: match.cycle, innings, over };

  // Locked as soon as any ball of the over exists, including a wide or no-ball.
  if (await Ball.exists(key)) {
    throw new PredictionError(409, 'LOCKED', 'Predictions for this over are closed');
  }
  if (!overExists(match, innings, over)) {
    throw new PredictionError(400, 'NO_SUCH_OVER', 'This over does not exist in the match');
  }

  const chosen = Object.fromEntries(
    Object.entries(picks ?? {}).filter(([k, v]) => MARKET_KEYS.includes(k) && v != null),
  );
  if (!bucket && Object.keys(chosen).length === 0) {
    throw new PredictionError(400, 'VALIDATION_ERROR', 'Pick at least one prediction');
  }

  try {
    return await Prediction.create({ ...key, userId, bucket, picks: chosen });
  } catch (err) {
    if (err.code !== 11000) throw err;
  }
  // Already predicted this over: add the new picks, but only where nothing was picked yet.
  const fields = {};
  if (bucket) fields.bucket = bucket;
  for (const [k, v] of Object.entries(chosen)) fields[`picks.${k}`] = v;
  const unset = Object.fromEntries(Object.keys(fields).map((f) => [f, null]));
  const updated = await Prediction.findOneAndUpdate(
    { ...key, userId, scoredAt: null, ...unset },
    { $set: fields },
    { returnDocument: 'after' },
  );
  if (!updated) {
    throw new PredictionError(
      409,
      'DUPLICATE',
      bucket && Object.keys(chosen).length === 0
        ? 'You already predicted this over'
        : 'You already made that pick for this over',
    );
  }
  return updated;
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
  const balls = await Ball.find(key, { runs: 1, batterRuns: 1, extra: 1, wicket: 1 }).lean();
  const stats = overStats(balls);
  const overRuns = stats.runs;
  const actualBucket = bucketFor(overRuns);
  const results = marketResults(stats);

  let scored = 0;
  const pending = await Prediction.find({ ...key, scoredAt: null }).lean();
  for (const p of pending) {
    const breakdown = scorePicks(p.picks, results);
    if (p.bucket) breakdown.runs = scorePrediction(p.bucket, actualBucket);
    const points = Object.values(breakdown).reduce((a, b) => a + b, 0);
    // Right calls: the exact runs range, and every market picked right.
    const correct =
      (p.bucket && breakdown.runs === POINTS_EXACT ? 1 : 0) +
      MARKET_KEYS.filter((k) => p.picks?.[k] != null && breakdown[k] > 0).length;
    const { modifiedCount } = await Prediction.updateOne(
      { _id: p._id, scoredAt: null },
      {
        $set: {
          overRuns,
          actualBucket,
          results,
          breakdown,
          points,
          correct,
          scoredAt: new Date(),
        },
      },
    );
    scored += modifiedCount;
    if (modifiedCount && store) {
      await store
        .add(matchId, cycle, p.userId.toString(), points, correct)
        .catch((err) => console.error(`[leaderboard] Redis add failed: ${err.message}`));
    }
  }

  if (scored > 0) {
    getHub().publish(
      matchId,
      JSON.stringify({
        type: 'leaderboard',
        over: { cycle, innings, over, overRuns, actualBucket, results, stats },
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
        // Right calls. Predictions scored before markets existed have no `correct`: there an
        // exact runs range (10 points) was the one right call.
        exact: {
          $sum: {
            $ifNull: ['$correct', { $cond: [{ $eq: ['$points', POINTS_EXACT] }, 1, 0] }],
          },
        },
      },
    },
    { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'user' } },
    {
      $set: {
        name: { $ifNull: [{ $first: '$user.name' }, ''] },
        badges: { $ifNull: [{ $first: '$user.badges' }, null] },
      },
    },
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
    badges: r.badges ?? null,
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
    .select('name badges')
    .lean();
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  return rows
    .map((r) => ({
      ...r,
      name: byId.get(r.userId)?.name ?? '',
      badges: byId.get(r.userId)?.badges ?? null,
    }))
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
      exact: r.exact, // right calls (kept as "exact" for older clients)
      predictions: r.predictions,
      badge: badgeOf(r.badges),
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
    picks: p.picks ?? {},
    toss: p.toss ?? null,
    overRuns: p.overRuns,
    actualBucket: p.actualBucket,
    results: p.results ?? null,
    breakdown: p.breakdown ?? null,
    correct: p.correct ?? null,
    points: p.points,
    scoredAt: p.scoredAt,
  };
}
