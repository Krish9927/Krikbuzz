import { ensureMatch } from '../lib/matches.js';
import { createSimulator } from './simulator.js';

export const DEMO_MATCH = {
  id: 'demo',
  title: 'Harbour Hawks vs Desert Falcons',
  teams: ['Harbour Hawks', 'Desert Falcons'],
  maxOvers: 20,
};

/** Creates the demo match if needed and resumes its simulator (unless an admin stopped it). */
export async function bootDemo({ intervalMs, seed, autostart }) {
  await ensureMatch(DEMO_MATCH);
  const sim = createSimulator({ matchId: DEMO_MATCH.id, intervalMs, seed });
  if (autostart) await sim.resume();
  return sim;
}
