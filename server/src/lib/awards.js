import mongoose from 'mongoose';
import { Award } from '../models/Award.js';
import { Prediction } from '../models/Prediction.js';
import { User } from '../models/User.js';
import { getHub } from '../realtime/hub.js';
import { leaderboard } from './predictions.js';
import { BADGE_ORDER, BADGES, badgeOf } from './badges.js';
import { MARKETS } from './markets.js';

const SPECIALTY = {
  runs: 'runs',
  toss: 'the toss',
  ...Object.fromEntries(Object.entries(MARKETS).map(([k, m]) => [k, m.label.toLowerCase()])),
};

/** The market a fan scored most points in during one cycle, or null. */
async function specialties(matchId, cycle, userIds) {
  const rows = await Prediction.aggregate([
    {
      $match: {
        matchId,
        cycle,
        scoredAt: { $ne: null },
        userId: { $in: userIds.map((id) => new mongoose.Types.ObjectId(id)) },
      },
    },
    { $project: { userId: 1, parts: { $objectToArray: { $ifNull: ['$breakdown', {}] } } } },
    { $unwind: '$parts' },
    { $group: { _id: { u: '$userId', k: '$parts.k' }, points: { $sum: '$parts.v' } } },
    { $sort: { points: -1, '_id.k': 1 } },
  ]);
  const best = new Map();
  for (const r of rows) {
    const id = r._id.u.toString();
    if (!best.has(id) && r.points > 0) best.set(id, r._id.k);
  }
  return best;
}

/** The comment written under each winner. */
export function awardComment(badge, { points, correct, specialty }) {
  const field = SPECIALTY[specialty] ?? null;
  const calls = `${correct} correct call${correct === 1 ? '' : 's'}`;
  if (badge === 'master') {
    return `Prediction Master: read the match like a captain, ${points} pts and ${calls}${
      field ? `, deadliest on ${field}` : ''
    }.`;
  }
  if (badge === 'pro') {
    return `Pro call-maker: ${points} pts from ${calls}${field ? `, sharpest on ${field}` : ''}.`;
  }
  return field
    ? `${field[0].toUpperCase()}${field.slice(1)} specialist: ${points} pts with ${calls}.`
    : `Specialist: ${points} pts with ${calls}.`;
}

export function awardJson(a) {
  return {
    matchId: a.matchId,
    cycle: a.cycle,
    rank: a.rank,
    userId: a.userId.toString(),
    name: a.name,
    badge: a.badge,
    badgeLabel: BADGES[a.badge].label,
    emoji: BADGES[a.badge].emoji,
    specialty: a.specialty,
    points: a.points,
    correct: a.correct,
    comment: a.comment,
    createdAt: a.createdAt,
  };
}

/**
 * Awards the top three fans of a finished cycle: an Award each and a badge on their account.
 * Idempotent (one award per place per cycle). Fans need at least one point to place.
 * Publishes { type: 'awards' } and returns the cycle's awards.
 */
export async function awardCycle(matchId, cycle) {
  const top = (await leaderboard(matchId, cycle, 3)).filter((r) => r.points > 0).slice(0, 3);
  const best = top.length
    ? await specialties(
        matchId,
        cycle,
        top.map((r) => r.userId),
      )
    : new Map();
  for (const [i, row] of top.entries()) {
    const badge = BADGE_ORDER[i];
    const specialty = best.get(row.userId) ?? null;
    const facts = { points: row.points, correct: row.exact, specialty };
    try {
      await Award.create({
        matchId,
        cycle,
        rank: i + 1,
        userId: row.userId,
        name: row.name,
        badge,
        specialty,
        points: row.points,
        correct: row.exact,
        comment: awardComment(badge, facts),
      });
    } catch (err) {
      if (err.code === 11000) continue; // already awarded
      throw err;
    }
    await User.updateOne({ _id: row.userId }, { $inc: { [`badges.${badge}`]: 1 } });
  }
  const awards = await cycleAwards(matchId, cycle);
  if (awards.length) {
    getHub().publish(matchId, JSON.stringify({ type: 'awards', cycle, awards }));
  }
  return awards;
}

/** The awards of one cycle, 1st first, each with the winner's current badge. */
export async function cycleAwards(matchId, cycle) {
  const awards = await Award.find({ matchId, cycle }).sort({ rank: 1 }).lean();
  const users = await User.find({ _id: { $in: awards.map((a) => a.userId) } })
    .select('badges')
    .lean();
  const byId = new Map(users.map((u) => [u._id.toString(), u]));
  return awards.map((a) => ({
    ...awardJson(a),
    holds: badgeOf(byId.get(a.userId.toString())?.badges),
  }));
}

/** The awards of the most recent finished cycle that has any. */
export async function latestAwards(matchId) {
  const last = await Award.findOne({ matchId }).sort({ cycle: -1 }).select('cycle').lean();
  return last ? { cycle: last.cycle, awards: await cycleAwards(matchId, last.cycle) } : null;
}
