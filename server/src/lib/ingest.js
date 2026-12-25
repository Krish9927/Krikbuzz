import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { applyBall, createInnings } from './scoring.js';
import { getHub } from '../realtime/hub.js';
import { matchSummary } from './matches.js';
import { finishesOver, scoreOver } from './predictions.js';
import { getCommentaryQueue } from '../ai/commentary.js';
import { initialLineup, nextLineup } from './players.js';
import { nextStats, upcomingBowler } from '../sim/model.js';
import { ballEvents } from './events.js';
import { fastScenes, pickDismissal, scenesFor } from './clips.js';
import { profileOf } from '../sim/profiles.js';
import { awardCycle } from './awards.js';
import { scheduleInningsSummary } from './summaries.js';
import { scheduleArchive } from './archive.js';

const MAX_RETRIES = 25;

export class IngestError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * The one write path for balls.
 * 1. Score the delivery with the pure engine.
 * 2. In ONE atomic update, guarded by the lastSeq we read, save the new match state and
 *    take seq = lastSeq + 1. A concurrent ingest makes the guard fail and we retry, so
 *    seqs are unique, strictly increasing and never reused or reset.
 * 3. Insert the ball, then publish it to the hub.
 * Returns { ball, match, scenes }: scenes are the animations to play (lib/clips.js). With `clipMs`
 * they are fast-forwarded to fit that time, and breaks do not stop play.
 *
 * To save round trips the simulator passes the match it has just read (`known`, a lean copy) and
 * other fields to save with it (`alsoSet`). `onTime` is awaited before the ball is published.
 */
export async function ingestBall(
  matchId,
  outcome,
  { overBreakMs = 0, clipMs = 0, known = null, alsoSet = {}, onTime = null } = {},
) {
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    const match = (attempt === 0 && known) || (await Match.findById(matchId).lean());
    if (!match) throw new IngestError('NOT_FOUND', `Match ${matchId} not found`);
    if (match.status !== 'live') throw new IngestError('NOT_LIVE', 'Match is not live');

    const inningsIndex = match.currentInnings;
    const current = match.innings[inningsIndex];
    const { state, ball } = applyBall(current.state, outcome); // throws on invalid outcome

    const update = { ...alsoSet, [`innings.${inningsIndex}.state`]: state };

    // Players (only when the match has squads): who faced and who bowled this delivery.
    let players = { batter: null, bowler: null };
    let stats = { before: null, after: null };
    const dismiss = (bowlType) => {
      if (!ball.wicket) return;
      ball.dismissal = pickDismissal({ cycle: match.cycle, seq: match.lastSeq + 1, bowlType });
    };
    if (match.squads) {
      const lineup = current.lineup ?? initialLineup();
      const battingSquad = match.squads[current.battingTeam] ?? [];
      players = {
        batter: battingSquad[lineup.striker] ?? null,
        // The plain rotation, or the captain's choice when the match has player skills.
        bowler: upcomingBowler(match, current),
      };
      dismiss(profileOf(match, current.bowlingTeam, players.bowler).bowlType);
      const overComplete = ball.isLegal && ball.ballInOver === 6;
      update[`innings.${inningsIndex}.lineup`] = {
        ...nextLineup(lineup, ball, { overComplete }),
        bowler: players.bowler,
        bowlerOver: ball.over,
      };
      stats = { before: current.stats, after: nextStats(current.stats, ball, players) };
      update[`innings.${inningsIndex}.stats`] = stats.after;
    } else {
      dismiss(null);
    }

    if (state.complete) Object.assign(update, nextPhase(match, inningsIndex, state));

    const updated = await Match.findOneAndUpdate(
      { _id: matchId, lastSeq: match.lastSeq },
      { $set: update, $inc: { lastSeq: 1 } },
      { returnDocument: 'after' },
    );
    if (!updated) continue; // someone else ingested first: re-read and retry

    const batterNow = players.batter && stats.after?.batters?.[players.batter];
    const doc = await Ball.create({
      ...ball,
      battingTeam: current.battingTeam,
      bowlingTeam: current.bowlingTeam,
      ...players,
      events: ballEvents(ball, { ...stats, ...players }),
      batterScore: batterNow ? { runs: batterNow.runs, balls: batterNow.balls } : null,
      matchId,
      seq: updated.lastSeq,
      cycle: match.cycle,
      innings: inningsIndex + 1,
    });
    const stored = toBallJson(doc);
    const { scenes, overlay = null } = clipMs
      ? fastScenes({ ball: stored, state, match: updated, clipMs })
      : { scenes: scenesFor({ ball: stored, state, match: updated, overBreakMs }) };
    await onTime?.();
    getHub().publish(
      matchId,
      JSON.stringify({
        type: 'ball',
        seq: stored.seq,
        ball: stored,
        match: matchSummary(updated),
        scenes,
        ...(overlay && { overlay }),
        serverTs: Date.now(), // lets clients measure delivery latency
      }),
    );

    // Commentary is queued, never awaited: the LLM can be slow or down without delaying balls.
    getCommentaryQueue()?.enqueue(matchId, stored);

    // Scoring runs AFTER the ball is published, so a slow or failing score never delays or
    // breaks the live feed. scoreOver is idempotent, so it can safely be re-run.
    if (finishesOver(ball, state)) {
      await scoreOver({
        matchId,
        cycle: match.cycle,
        innings: inningsIndex + 1,
        over: ball.over,
      }).catch((err) => console.error('[predictions] scoring failed:', err));
    }
    // The innings just ended: write its highlights in the background (never delays the feed).
    if (state.complete) {
      const summary = scheduleInningsSummary({
        matchId,
        cycle: match.cycle,
        innings: inningsIndex + 1,
        match: updated, // the next match may have replaced it in the database by then
      });
      // The match ended: archive the cycle once its last summary is stored (data retention).
      if (updated.status === 'completed') {
        // Every over is scored by now (scoreOver ran above): crown the top three predictors.
        awardCycle(matchId, match.cycle).catch((err) =>
          console.error(`[awards] ${matchId} cycle ${match.cycle}: ${err.message}`),
        );
        scheduleArchive({
          matchId,
          cycle: match.cycle,
          after: summary,
          hints: {
            status: 'completed',
            result: updated.result,
            endedAt: updated.completedAt,
            teams: updated.teams, // the next toss may swap them before the archive is written
          },
        });
      }
    }
    return { ball: stored, match: updated, scenes };
  }
  throw new IngestError('CONFLICT', 'Too many concurrent writes, try again');
}

/** Fields to $set when an innings ends: start the chase, or finish the match. */
function nextPhase(match, inningsIndex, state) {
  if (inningsIndex === 0) {
    const [first, second] = [match.teams[0], match.teams[1]];
    return {
      currentInnings: 1,
      'innings.1': {
        battingTeam: second,
        bowlingTeam: first,
        state: createInnings({ maxOvers: match.maxOvers, target: state.runs + 1 }),
      },
    };
  }
  return { status: 'completed', result: resultText(match, state), completedAt: new Date() };
}

function resultText(match, chase) {
  const [first, second] = match.teams;
  const needed = chase.target;
  if (chase.runs >= needed) {
    const left = chase.maxWickets - chase.wickets;
    return `${second} won by ${left} wicket${left === 1 ? '' : 's'}`;
  }
  if (chase.runs === needed - 1) return 'Match tied';
  const margin = needed - 1 - chase.runs;
  return `${first} won by ${margin} run${margin === 1 ? '' : 's'}`;
}

/** A stored ball without Mongo internals. */
export function toBallJson(doc) {
  const ball = doc.toObject ? doc.toObject() : { ...doc };
  delete ball._id;
  delete ball.__v;
  return ball;
}
