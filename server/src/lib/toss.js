import { randomInt } from 'node:crypto';
import { Match } from '../models/Match.js';
import { Prediction } from '../models/Prediction.js';
import { getHub } from '../realtime/hub.js';
import { freshInnings, kitOf, matchSummary, openToss } from './matches.js';
import { getLeaderboardStore, leaderboard, PredictionError } from './predictions.js';
import { TOSS_CLIP_MS } from './clips.js';

/** Points for calling the toss right: an even chance, so about a fair over pick on average. */
export const TOSS_POINTS = 5;
/** The coin goes up this long after predictions close, so a pick being saved still counts. */
export const TOSS_GRACE_MS = 300;

/** The toss pick is stored as a prediction of "innings 0, over 0": one per fan per match. */
const tossKey = (matchId, cycle) => ({ matchId, cycle, innings: 0, over: 0 });

/** True while the match waits for its toss: no ball can be bowled yet. */
export const tossOpen = (match) => match.toss?.status === 'open';

/** A live match that has not had a toss or a ball yet (e.g. the very first one). */
export function needsToss(match) {
  const [first] = match.innings;
  return (
    match.status === 'live' &&
    !match.toss &&
    match.currentInnings === 0 &&
    first.state.legalBalls === 0 &&
    first.state.runs === 0
  );
}

/** Opens the toss of a match created without one (with the sides of `fixture`), and tells everybody. */
export async function startToss({ _id: matchId, maxOvers }, tossMs, fixture = null) {
  const match = await Match.findOneAndUpdate(
    { _id: matchId, toss: null },
    {
      $set: {
        toss: openToss(tossMs),
        ...fixture,
        ...(fixture && { innings: freshInnings(fixture.teams, maxOvers) }),
      },
    },
    { returnDocument: 'after' },
  );
  if (match) {
    getHub().publish(matchId, JSON.stringify({ type: 'cycle', match: matchSummary(match) }));
  }
  return match;
}

/** Saves or switches a fan's call of the toss. Throws PredictionError once it is closed. */
export async function pickToss({ match, userId, team }) {
  const closed = new PredictionError(409, 'LOCKED', 'Predictions for the toss are closed');
  if (!match.teams.includes(team)) {
    throw new PredictionError(400, 'VALIDATION_ERROR', 'Pick one of the two teams');
  }
  if (!tossOpen(match) || Date.now() >= new Date(match.toss.closesAt).getTime()) throw closed;
  try {
    return await Prediction.findOneAndUpdate(
      { ...tossKey(match._id, match.cycle), userId, scoredAt: null },
      { $set: { toss: team } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );
  } catch (err) {
    if (err.code === 11000) throw closed; // already scored
    throw err;
  }
}

/**
 * Tosses the coin: picks the winner and what they choose, puts the side batting first at
 * teams[0], publishes the toss video and scores the calls. The result is drawn only now, so
 * nothing gives it away before. Returns { match, scenes }, or null if it was tossed already.
 */
export async function flipToss(match, { random = () => randomInt(2) } = {}) {
  const winner = match.teams[random()];
  const loser = match.teams.find((t) => t !== winner);
  const decision = random() === 0 ? 'bat' : 'field';
  const teams = decision === 'bat' ? [winner, loser] : [loser, winner];
  const updated = await Match.findOneAndUpdate(
    { _id: match._id, cycle: match.cycle, 'toss.status': 'open' },
    {
      $set: {
        'toss.status': 'done',
        'toss.winner': winner,
        'toss.decision': decision,
        teams,
        innings: freshInnings(teams, match.maxOvers),
      },
    },
    { returnDocument: 'after' },
  );
  if (!updated) return null;
  const scenes = [{ type: 'toss', ms: TOSS_CLIP_MS, kit: kitOf(updated, winner) }];
  getHub().publish(
    match._id,
    JSON.stringify({ type: 'toss', match: matchSummary(updated), scenes, serverTs: Date.now() }),
  );
  await scoreToss({ matchId: match._id, cycle: match.cycle, winner }).catch((err) =>
    console.error('[predictions] scoring the toss failed:', err),
  );
  return { match: updated, scenes };
}

/** Scores the calls not scored yet, so running it again changes nothing. Returns how many. */
export async function scoreToss({ matchId, cycle, winner }) {
  const store = getLeaderboardStore();
  let scored = 0;
  for (const p of await Prediction.find({ ...tossKey(matchId, cycle), scoredAt: null }).lean()) {
    const correct = p.toss === winner ? 1 : 0;
    const points = correct * TOSS_POINTS;
    const { modifiedCount } = await Prediction.updateOne(
      { _id: p._id, scoredAt: null },
      { $set: { points, correct, breakdown: { toss: points }, scoredAt: new Date() } },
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
      JSON.stringify({ type: 'board', leaderboard: await leaderboard(matchId, cycle) }),
    );
  }
  return scored;
}
