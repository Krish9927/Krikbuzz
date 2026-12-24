import { ensureMatch, DEMO_MATCH, kitOf } from '../lib/matches.js';
import { drawFixture, FRANCHISES } from './franchises.js';
import { createSimulator } from './simulator.js';
import { createClusteredSimulator } from './cluster.js';
import { rebuildLeaderboard } from '../lib/predictions.js';
import { Match } from '../models/Match.js';

export { DEMO_MATCH };

/**
 * Every new match draws two sides (franchises.js).
 * Creates the demo match if needed and resumes its simulator (unless an admin stopped it).
 * With `redis`, the simulator only runs on the instance holding the leader lock; the new leader
 * first rebuilds the Redis leaderboard from MongoDB.
 */
export async function bootDemo({
  intervalMs,
  overBreakMs,
  tossMs,
  pauseMs,
  paceByClips = false,
  seed,
  autostart,
  redis,
  instanceId,
  leader = {},
}) {
  await ensureMatch({ ...DEMO_MATCH, ...drawFixture() });
  const sim = createSimulator({
    matchId: DEMO_MATCH.id,
    intervalMs,
    overBreakMs,
    tossMs,
    pauseMs,
    paceByClips,
    seed,
    draw: drawFixture,
  });
  /** A stored match with sides or shirts that are no longer ours gives way to a new one at once. */
  const retireOldSides = async () => {
    const match = await Match.findById(DEMO_MATCH.id).select('teams kits').lean();
    const ours = (t) => FRANCHISES.some((f) => f.name === t && f.colour === kitOf(match, t));
    if (!match.teams.every(ours)) await sim.reset();
  };
  if (!redis) {
    await retireOldSides();
    if (autostart) await sim.resume();
    return sim;
  }
  const clustered = createClusteredSimulator({
    sim,
    redis,
    instanceId,
    ttlMs: leader.ttlMs,
    renewMs: leader.renewMs,
    onElected: async () => {
      await retireOldSides();
      await rebuildLeaderboard(DEMO_MATCH.id);
    },
    // Like the single-instance case: without autostart the leader waits for an admin's start.
    resumeOnElection: autostart,
  });
  return clustered.boot();
}
