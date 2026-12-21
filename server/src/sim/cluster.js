import { Match } from '../models/Match.js';
import { createLeaderLock, runLeadership } from './leader.js';
import { registerSimulator } from './simulator.js';

/**
 * Runs a simulator on whichever instance holds the match's leader lock. Every instance builds
 * one, so another can take over when the leader dies, but only the leader ticks.
 *
 * Admin commands (start, stop, speed, reset) can reach any instance:
 * - on the leader they run directly;
 * - elsewhere the desired running flag / speed is saved to MongoDB (so any future leader honours
 *   it) and the command goes to the leader on "<prefix>sim:control:<matchId>".
 *
 * Same interface as a plain simulator, so the routes do not change.
 */
export function createClusteredSimulator({
  sim,
  redis,
  instanceId,
  ttlMs = 10_000,
  renewMs = 3_000,
  onElected,
  resumeOnElection = true,
  log = console,
}) {
  const { client, subscriber, prefix } = redis;
  const { matchId } = sim;
  const channel = `${prefix}sim:control:${matchId}`;
  const lock = createLeaderLock({
    client,
    key: `${prefix}sim:lock:${matchId}`,
    id: instanceId,
    ttlMs,
  });
  let leadership = null;
  let desired = sim.status(); // what non-leaders report: the persisted running flag and speed

  const apply = (cmd) => {
    switch (cmd.action) {
      case 'start':
        return sim.start();
      case 'stop':
        return sim.stop();
      case 'reset':
        return sim.reset();
      case 'speed':
        return sim.setSpeed(cmd.intervalMs);
      default:
        throw new Error(`Unknown simulator command ${cmd.action}`);
    }
  };

  const onControl = (json) => {
    if (!leadership?.isLeader()) return;
    Promise.resolve()
      .then(() => apply(JSON.parse(json)))
      .catch((err) => log.error(`[simulator ${matchId}] control failed: ${err.message}`));
  };

  async function readDesired() {
    const m = await Match.findById(matchId).select('simulator').lean();
    desired = {
      matchId,
      running: m?.simulator?.running !== false,
      intervalMs: m?.simulator?.intervalMs ?? desired.intervalMs,
    };
    return desired;
  }

  async function command(cmd) {
    if (leadership?.isLeader()) return { ...(await apply(cmd)), leader: true };
    const set = {};
    if (cmd.action === 'start' || cmd.action === 'stop')
      set['simulator.running'] = cmd.action === 'start';
    if (cmd.action === 'speed') set['simulator.intervalMs'] = cmd.intervalMs;
    if (Object.keys(set).length) await Match.updateOne({ _id: matchId }, { $set: set });
    await client.publish(channel, JSON.stringify(cmd));
    return { ...(await readDesired()), leader: false };
  }

  const clustered = {
    matchId,
    /** Subscribes to commands and joins the election. Resolves after the first attempt. */
    async boot() {
      await subscriber.subscribe(channel, onControl);
      await readDesired();
      leadership = runLeadership({
        lock,
        renewMs,
        log,
        onElected: async () => {
          await onElected?.();
          // resume() reloads the RNG and state the previous leader saved, and honours the
          // persisted running flag (an admin's stop survives a takeover).
          if (resumeOnElection) await sim.resume();
        },
        onDemoted: () => sim.dispose(),
      });
      await leadership.firstCheck;
      return clustered;
    },
    isLeader: () => leadership?.isLeader() ?? false,
    start: () => command({ action: 'start' }),
    stop: () => command({ action: 'stop' }),
    reset: () => command({ action: 'reset' }),
    setSpeed: (intervalMs) => command({ action: 'speed', intervalMs }),
    status: () => ({
      ...(clustered.isLeader() ? sim.status() : desired),
      leader: clustered.isLeader(),
      instanceId,
    }),
    async dispose() {
      await leadership?.stop();
      await subscriber.unsubscribe(channel, onControl).catch(() => {});
      await sim.dispose();
    },
  };
  registerSimulator(matchId, clustered);
  return clustered;
}
