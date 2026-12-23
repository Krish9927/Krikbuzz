import { ensureMatch, DEMO_MATCH } from '../lib/matches.js';
import { createSimulator } from './simulator.js';
import { createClusteredSimulator } from './cluster.js';
import { rebuildLeaderboard } from '../lib/predictions.js';

export { DEMO_MATCH };

/**
 * Creates the demo match if needed and resumes its simulator (unless an admin stopped it).
 * With `redis`, the simulator only runs on the instance holding the leader lock; the new leader
 * first rebuilds the Redis leaderboard from MongoDB.
 */
export async function bootDemo({
  intervalMs,
  overBreakMs,
  paceByClips = false,
  seed,
  autostart,
  redis,
  instanceId,
  leader = {},
}) {
  await ensureMatch(DEMO_MATCH);
  const sim = createSimulator({
    matchId: DEMO_MATCH.id,
    intervalMs,
    overBreakMs,
    paceByClips,
    seed,
  });
  if (!redis) {
    if (autostart) await sim.resume();
    return sim;
  }
  const clustered = createClusteredSimulator({
    sim,
    redis,
    instanceId,
    ttlMs: leader.ttlMs,
    renewMs: leader.renewMs,
    onElected: () => rebuildLeaderboard(DEMO_MATCH.id),
    // Like the single-instance case: without autostart the leader waits for an admin's start.
    resumeOnElection: autostart,
  });
  return clustered.boot();
}
