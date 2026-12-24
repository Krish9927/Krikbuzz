import { Ball } from '../models/Ball.js';

/** Most balls returned by one request; clients page with since = last seq they got. */
export const BALLS_LIMIT = 1000;

/** "?since=" as a non-negative integer. Missing or invalid values mean 0 (everything). */
export function parseSince(raw) {
  return typeof raw === 'string' && /^\d{1,15}$/.test(raw) ? Number(raw) : 0;
}

/**
 * Balls with seq > since, ascending. The filter (matchId equality, seq range) and the sort
 * (seq) are both served by the { matchId: 1, seq: 1 } index: no collection scan, no in-memory sort.
 */
export function ballsSince(matchId, since) {
  return Ball.find({ matchId, seq: { $gt: since } }, { _id: 0, __v: 0, finishedAt: 0 })
    .sort({ seq: 1 })
    .limit(BALLS_LIMIT)
    .lean();
}

/** Every ball with seq > since (pages through BALLS_LIMIT at a time). */
export async function allBallsSince(matchId, since) {
  const all = [];
  for (let after = since; ;) {
    const page = await ballsSince(matchId, after);
    all.push(...page);
    if (page.length < BALLS_LIMIT) return all;
    after = page.at(-1).seq;
  }
}

/** Balls with after < seq < before, ascending (used to fill a gap). */
export function ballsBetween(matchId, after, before) {
  return Ball.find({ matchId, seq: { $gt: after, $lt: before } }, { _id: 0, __v: 0, finishedAt: 0 })
    .sort({ seq: 1 })
    .lean();
}
