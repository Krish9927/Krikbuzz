import { ensureMatch, DEMO_MATCH } from '../lib/matches.js';
import { createSimulator } from './simulator.js';

export { DEMO_MATCH };

/** Creates the demo match if needed and resumes its simulator (unless an admin stopped it). */
export async function bootDemo({ intervalMs, seed, autostart }) {
  await ensureMatch(DEMO_MATCH);
  const sim = createSimulator({ matchId: DEMO_MATCH.id, intervalMs, seed });
  if (autostart) await sim.resume();
  return sim;
}
