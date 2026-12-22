import { Match } from '../models/Match.js';
import { ingestBall } from '../lib/ingest.js';
import { startNewCycle } from '../lib/matches.js';
import { createRng, seedFrom } from './rng.js';
import { pickOutcome } from './outcomes.js';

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
 */
export function createSimulator({
  matchId,
  intervalMs = 2000,
  seed = matchId,
  pauseMs = 10_000,
  maxOvers, // overs per innings for each new cycle; undefined keeps the match's
}) {
  let rng = null;
  let timer = null;
  let running = false;
  let interval = intervalMs;
  let busy = Promise.resolve();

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

  /** One tick: a ball if live; a new cycle once the post-match pause is over. */
  async function step() {
    if (!rng) await load();
    const match = await Match.findById(matchId).lean();
    if (match.status === 'completed') {
      const waited = Date.now() - new Date(match.completedAt).getTime();
      if (waited < pauseMs) return { type: 'paused', remainingMs: pauseMs - waited };
      await startNewCycle(matchId, { maxOvers });
      return { type: 'cycle' };
    }
    const outcome = pickOutcome(rng.next());
    await persist({ rngState: rng.state });
    const { ball, match: updated } = await ingestBall(matchId, outcome);
    return { type: 'ball', ball, status: updated.status };
  }

  function schedule(ms) {
    clearTimeout(timer);
    timer = setTimeout(tick, ms);
    timer.unref?.();
  }

  function tick() {
    busy = step()
      .then((r) => (r.type === 'paused' ? r.remainingMs : interval))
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
      await startNewCycle(matchId, { maxOvers });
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

/** Disposes every simulator (tests and shutdown). */
export async function disposeAllSimulators() {
  await Promise.all([...registry.values()].map((s) => s.dispose()));
  registry.clear();
}
