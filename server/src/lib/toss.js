import { randomInt } from 'node:crypto';
import { Match } from '../models/Match.js';
import { Prediction } from '../models/Prediction.js';
import { getHub } from '../realtime/hub.js';
import { freshInnings, kitOf, matchSummary, openToss, pickKits, startNewCycle } from './matches.js';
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

/**
 * Draws the match after this one, so its toss can be called while this one goes on (play that
 * never stops has no time for a toss in between). Clients see it with the next ball.
 */
export async function announceNext(match, fixture = null) {
  const next = fixture ?? { title: match.title, teams: match.teams, kits: pickKits(match.teams) };
  await Match.updateOne({ _id: match._id, cycle: match.cycle, next: null }, { $set: { next } });
}

/**
 * Saves or switches a fan's call of the toss: the next match's if it is announced, else this
 * one's. Throws PredictionError once it is closed.
 */
export async function pickToss({ match, userId, team }) {
  const closed = new PredictionError(409, 'LOCKED', 'Predictions for the toss are closed');
  const { next } = match;
  if (!(next ?? match).teams.includes(team)) {
    throw new PredictionError(400, 'VALIDATION_ERROR', 'Pick one of the two teams');
  }
  const open = tossOpen(match) && Date.now() < new Date(match.toss.closesAt).getTime();
  if (!next && !open) throw closed;
  const cycle = next ? match.cycle + 1 : match.cycle;
  let pick;
  try {
    pick = await Prediction.findOneAndUpdate(
      { ...tossKey(match._id, cycle), userId, scoredAt: null },
      { $set: { toss: team } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );
  } catch (err) {
    if (err.code === 11000) throw closed; // already scored
    throw err;
  }
  // The coin of the next match goes up the moment this one ends: a call saved too late is void.
  if (next && !(await Match.exists({ _id: match._id, cycle: match.cycle, status: 'live' }))) {
    const { deletedCount } = await Prediction.deleteOne({ _id: pick._id, scoredAt: null });
    if (deletedCount) throw closed;
  }
  return pick;
}

const coin = () => randomInt(2);

/** Tosses the coin: { winner, decision, teams }, with the side batting first at teams[0]. */
function drawToss(sides, random = coin) {
  const winner = sides[random()];
  const loser = sides.find((t) => t !== winner);
  const decision = random() === 0 ? 'bat' : 'field';
  return { winner, decision, teams: decision === 'bat' ? [winner, loser] : [loser, winner] };
}

/** The toss video to show small over the play, and what happened in words. */
const tossOverlay = ({ winner, decision }, kit) => ({
  type: 'toss',
  ms: TOSS_CLIP_MS,
  kit,
  text: `${winner} won the toss and chose to ${decision}`,
});

/**
 * Starts the next match with its toss already decided, so the first ball can follow at once. It is
 * the announced match (announceNext) or, if there is none, `fixture`, or the same sides again.
 */
export async function startTossedCycle(matchId, { fixture = null, random } = {}) {
  const match = await Match.findById(matchId).select('teams next').lean();
  const sides = match.next ?? fixture ?? { teams: match.teams };
  const { teams, ...toss } = drawToss(sides.teams, random);
  const kits = sides.kits ?? pickKits(teams);
  const updated = await startNewCycle(matchId, {
    fixture: { ...sides, teams, kits },
    toss: { status: 'done', ...toss },
    overlay: tossOverlay(toss, kits[toss.winner]),
  });
  await scoreToss({ matchId, cycle: updated.cycle, winner: toss.winner }).catch(scoringFailed);
  return updated;
}

const scoringFailed = (err) => console.error('[predictions] scoring the toss failed:', err);

/**
 * Tosses the coin: picks the winner and what they choose, puts the side batting first at
 * teams[0], publishes the toss video and scores the calls. The result is drawn only now, so
 * nothing gives it away before. With `overlay` the video plays over the first balls. Returns { match, scenes }, or null if it was tossed already.
 */
export async function flipToss(match, { random, overlay = false } = {}) {
  const { winner, decision, teams } = drawToss(match.teams, random);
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
  const kit = kitOf(updated, winner);
  const scenes = overlay ? [] : [{ type: 'toss', ms: TOSS_CLIP_MS, kit }];
  getHub().publish(
    match._id,
    JSON.stringify({
      type: 'toss',
      match: matchSummary(updated),
      scenes,
      ...(overlay && { overlay: tossOverlay({ winner, decision }, kit) }),
      serverTs: Date.now(),
    }),
  );
  await scoreToss({ matchId: match._id, cycle: match.cycle, winner }).catch(scoringFailed);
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
