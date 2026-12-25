import { Match } from '../models/Match.js';
import { ingestBall } from '../lib/ingest.js';
import { startNewCycle } from '../lib/matches.js';
import {
  announceNext,
  flipToss,
  needsToss,
  startToss,
  startTossedCycle,
  tossOpen,
  TOSS_GRACE_MS,
} from '../lib/toss.js';
import { createRng, seedFrom } from './rng.js';
import { pickOutcome } from './outcomes.js';
import { ballContext, pickContextOutcome } from './model.js';
import { hasProfiles } from './profiles.js';
import { FAST_GAP_MS, playTime } from '../lib/clips.js';

export const MIN_INTERVAL_MS = 100;
export const MAX_INTERVAL_MS = 60_000;
/** A ball may take this much longer than usual to prepare and still come on time. */
const PREP_RESERVE_MS = 400;
/** After a late ball the next ones come this much sooner, until play is on schedule again. */
const CATCH_UP_MS = 200;

const registry = new Map();
export const getSimulator = (matchId) => registry.get(matchId);
/** Puts a wrapper (e.g. the clustered simulator) in place of the plain one for a match. */
export const registerSimulator = (matchId, sim) => registry.set(matchId, sim);

/**
 * Drives one match with random balls. All progress (match state, RNG state, running flag,
 * speed) is persisted, so a new simulator for the same match resumes where the last one was.
 *
 * step() plays exactly one tick and is what tests call; start() schedules ticks with timers.
 * With paceByClips the next tick also waits until this ball's animations have played, whatever the
 * interval: a ball never comes while the previous one is still on screen.
 * After the last ball of an over the next tick waits overBreakMs (if longer than the interval).
 *
 * With ballGapMs play never stops: a ball comes every ballGapMs (or interval, if longer). It is
 * prepared a little early and held until its time, so a slow database does not delay it. Videos are
 * fast-forwarded to fit, breaks play over the balls that follow, the next match starts right after
 * the last ball, and its toss is called during the second innings. The other waits do not apply.
 */
export function createSimulator({
  matchId,
  intervalMs = 2000,
  seed = matchId,
  pauseMs = 10_000,
  draw = null, // draw(previousTeams) gives the sides of the next match; null = the same again
  tossMs = 0, // how long toss predictions stay open (TOSS_MS); 0 = no toss
  overBreakMs = 0, // the app passes OVER_BREAK_MS (default 5000); tests run without breaks
  paceByClips = false, // the app turns it on (PACE_BY_CLIPS)
  ballGapMs = 0, // the app passes BALL_GAP_MS (default 2600)
}) {
  let rng = null;
  let timer = null;
  let running = false;
  let interval = intervalMs;
  let busy = Promise.resolve();
  let clipsUntil = 0; // when the clips of the last ball have finished
  let due = 0; // without stops: when the next ball is to be published
  let publishedAt = 0;
  let prepTimes = []; // ms from the start of a tick until its ball could be published, latest last

  const fast = ballGapMs > 0;
  const gap = () => Math.max(interval, ballGapMs);
  /** How long before `due` to start on a ball: what it usually takes, plus some reserve. */
  const lead = () => {
    const usual = [...prepTimes].sort((a, b) => a - b)[prepTimes.length >> 1] ?? 0;
    return Math.min(usual + PREP_RESERVE_MS, gap());
  };

  async function load() {
    const match = await Match.findById(matchId).lean();
    if (!match) throw new Error(`Match ${matchId} not found`);
    rng = createRng(match.simulator?.rngState ?? seedFrom(seed));
    interval = match.simulator?.intervalMs ?? interval;
    return match;
  }

  async function persist(fields) {
    const set = {};
    for (const [k, v] of Object.entries(fields)) set[`simulator.${k}`] = v;
    await Match.updateOne({ _id: matchId }, { $set: set });
  }

  /** Starts the next match. Without stops its toss has been called already. */
  const nextMatch = (teams) => {
    const fixture = draw?.(teams);
    return fast && tossMs > 0
      ? startTossedCycle(matchId, { fixture })
      : startNewCycle(matchId, { tossMs, fixture });
  };

  /** Holds a prepared ball until it is due. A test calling step() itself never waits. */
  async function untilDue(startedAt) {
    if (!running) return;
    prepTimes = [...prepTimes, Date.now() - startedAt].slice(-15);
    const wait = due - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    publishedAt = Date.now();
  }

  /** One tick: a ball if live; the toss first; a new cycle once the post-match pause is over. */
  async function step() {
    const startedAt = Date.now();
    if (!rng) await load();
    let match = await Match.findById(matchId).lean();
    if (match.status === 'completed') {
      const waited = Date.now() - new Date(match.completedAt).getTime();
      if (!fast && waited < pauseMs) return { type: 'paused', remainingMs: pauseMs - waited };
      await nextMatch(match.teams);
      return { type: 'cycle' };
    }
    if (fast && (tossOpen(match) || (tossMs > 0 && needsToss(match)))) {
      // The very first match, or a toss left open by a server that still waited for it.
      if (!match.toss) await startToss(match, 0, draw?.(match.teams));
      await flipToss(await Match.findById(matchId).lean(), { overlay: true });
      match = await Match.findById(matchId).lean();
    }
    if (tossMs > 0 && needsToss(match)) {
      await startToss(match, tossMs, draw?.(match.teams));
      return { type: 'cycle' };
    }
    if (tossOpen(match)) {
      const left = new Date(match.toss.closesAt).getTime() + TOSS_GRACE_MS - Date.now();
      if (left > 0) return { type: 'toss-open', remainingMs: left };
      const flipped = await flipToss(match);
      if (flipped && paceByClips) clipsUntil = Date.now() + playTime(flipped.scenes);
      return { type: 'toss' };
    }
    // With player skills the odds follow the match situation; without, the fixed T20 odds.
    const outcome = hasProfiles(match)
      ? pickContextOutcome(rng.next(), ballContext(match))
      : pickOutcome(rng.next());
    const {
      ball,
      match: updated,
      scenes,
    } = await ingestBall(matchId, outcome, {
      overBreakMs,
      clipMs: fast ? gap() - FAST_GAP_MS : 0,
      known: match,
      alsoSet: { 'simulator.rngState': rng.state },
      onTime: fast ? () => untilDue(startedAt) : null,
    });
    if (fast && tossMs > 0 && updated.status === 'live' && updated.currentInnings > 0) {
      if (!updated.next) await announceNext(updated, draw?.(updated.teams));
    } else if (paceByClips && !fast) clipsUntil = Date.now() + playTime(scenes);
    return { type: 'ball', ball, status: updated.status };
  }

  /** Next tick in `ms`, or later if clips are still playing (also after a speed change or reset). */
  function schedule(ms) {
    clearTimeout(timer);
    if (fast) due = Date.now() + ms;
    timer = setTimeout(tick, fast ? ms - lead() : Math.max(ms, clipsUntil - Date.now()));
    timer.unref?.();
  }

  /** One slot of play without stops: always a ball, and the next match as soon as one ends. */
  async function playSlot() {
    let r = await step();
    if (r.type === 'cycle') r = await step();
    if (r.status === 'completed') await step();
  }

  function tick() {
    busy = (fast ? playSlot() : step())
      .then((r) => {
        if (fast) return Math.max(due + gap(), publishedAt + gap() - CATCH_UP_MS) - Date.now();
        if (r.type === 'paused' || r.type === 'toss-open') return r.remainingMs;
        // The result stays up for the whole pause, counted from the end of the winning clip.
        if (r.type === 'ball' && r.status === 'completed' && paceByClips) {
          return Math.max(0, clipsUntil - Date.now()) + pauseMs;
        }
        if (r.type === 'ball' && r.status === 'live' && endsOver(r.ball)) {
          return Math.max(interval, overBreakMs);
        }
        return interval;
      })
      .catch((err) => {
        console.error(`[simulator ${matchId}]`, err.message);
        return interval;
      })
      .then((next) => {
        if (running) schedule(next);
      });
  }

  const sim = {
    matchId,
    step,
    /** Resume using the persisted running flag (used at boot). */
    async resume() {
      const match = await load();
      if (match.simulator?.running === false) return sim.status();
      return sim.start();
    },
    async start() {
      if (!rng) await load();
      running = true;
      await persist({ running: true });
      schedule(interval);
      return sim.status();
    },
    async stop() {
      running = false;
      clearTimeout(timer);
      await busy;
      await persist({ running: false });
      return sim.status();
    },
    /** Restart the match from ball one as a new cycle. seq keeps counting. */
    async reset() {
      clearTimeout(timer);
      await busy;
      const { teams } = await Match.findById(matchId).select('teams').lean();
      await nextMatch(teams);
      if (running) schedule(interval);
      return sim.status();
    },
    async setSpeed(ms) {
      interval = ms;
      await persist({ intervalMs: ms });
      if (running) schedule(interval);
      return sim.status();
    },
    status() {
      return { matchId, running, intervalMs: interval };
    },
    /** Stops timers without saving running=false, so the next boot resumes. */
    async dispose() {
      running = false;
      clearTimeout(timer);
      await busy;
    },
  };

  registry.set(matchId, sim);
  return sim;
}

/** True for the 6th legal ball of an over: the drinks-length break before the next one. */
export const endsOver = (ball) => ball.isLegal && ball.ballInOver === 6;

/** Disposes every simulator (tests and shutdown). */
export async function disposeAllSimulators() {
  await Promise.all([...registry.values()].map((s) => s.dispose()));
  registry.clear();
}
