import { Match } from '../models/Match.js';
import { ingestBall } from '../lib/ingest.js';
import { startNewCycle } from '../lib/matches.js';
import { flipToss, needsToss, startToss, tossOpen, TOSS_GRACE_MS } from '../lib/toss.js';
import { createRng, seedFrom } from './rng.js';
import { pickOutcome } from './outcomes.js';
import { ballContext, pickContextOutcome } from './model.js';
import { hasProfiles } from './profiles.js';
import { playTime } from '../lib/clips.js';

export const MIN_INTERVAL_MS = 100;
export const MAX_INTERVAL_MS = 60_000;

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
}) {
  let rng = null;
  let timer = null;
  let running = false;
  let interval = intervalMs;
  let busy = Promise.resolve();
  let clipsUntil = 0; // when the clips of the last ball have finished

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

  /** One tick: a ball if live; the toss first; a new cycle once the post-match pause is over. */
  async function step() {
    if (!rng) await load();
    const match = await Match.findById(matchId).lean();
    if (match.status === 'completed') {
      const waited = Date.now() - new Date(match.completedAt).getTime();
      if (waited < pauseMs) return { type: 'paused', remainingMs: pauseMs - waited };
      await startNewCycle(matchId, { tossMs, fixture: draw?.(match.teams) });
      return { type: 'cycle' };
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
    await persist({ rngState: rng.state });
    const {
      ball,
      match: updated,
      scenes,
    } = await ingestBall(matchId, outcome, {
      overBreakMs,
    });
    if (paceByClips) clipsUntil = Date.now() + playTime(scenes);
    return { type: 'ball', ball, status: updated.status };
  }

  /** Next tick in `ms`, or later if clips are still playing (also after a speed change or reset). */
  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(tick, Math.max(ms, clipsUntil - Date.now()));
    timer.unref?.();
  }

  function tick() {
    busy = step()
      .then((r) => {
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
      await startNewCycle(matchId, { tossMs, fixture: draw?.(teams) });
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
