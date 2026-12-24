import { evalScript } from '../redis/connection.js';

// Only the holder may extend or delete the lock: compare the stored id first, atomically.
const RENEW = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0
`;
const RELEASE = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

/**
 * A lease in Redis: SET key <id> NX PX ttl. The holder renews it before it expires. If the holder
 * dies, the key expires and another instance's acquire() succeeds (takeover). A clean shutdown
 * releases it so the takeover is immediate.
 */
export function createLeaderLock({ client, key, id, ttlMs = 10_000 }) {
  return {
    key,
    id,
    ttlMs,
    acquire: async () =>
      (await client.sendCommand(['SET', key, id, 'NX', 'PX', String(ttlMs)])) === 'OK',
    renew: async () => Number(await evalScript(client, RENEW, [key], [id, ttlMs])) === 1,
    release: async () => Number(await evalScript(client, RELEASE, [key], [id])) === 1,
    holder: () => client.get(key),
  };
}

/**
 * Keeps trying to hold `lock`: every `renewMs` the leader renews, everyone else tries to
 * acquire. onElected / onDemoted run on each change. When Redis cannot be reached the leader
 * steps down at once, because it can no longer prove it still holds the lease (two leaders would
 * be worse than none for a few seconds). renewMs must be well below the lock's ttl.
 *
 * Returns { isLeader(), firstCheck (promise), stop() }. stop() steps down and releases.
 */
export function runLeadership({ lock, renewMs = 3_000, onElected, onDemoted, log = console }) {
  let leader = false;
  let stopped = false;
  let timer = null;
  let current = Promise.resolve();

  const stepDown = async (why) => {
    leader = false;
    log.log(`[leader] ${lock.id} stepped down from ${lock.key} (${why})`);
    await onDemoted?.();
  };

  async function check() {
    try {
      if (leader) {
        if (!(await lock.renew())) await stepDown('lease lost');
      } else if (await lock.acquire()) {
        leader = true;
        log.log(`[leader] ${lock.id} leads ${lock.key}`);
        await onElected?.();
      }
    } catch (err) {
      log.warn(`[leader] ${lock.id}: ${err.message}`);
      if (leader) await stepDown('Redis unreachable');
    }
  }

  const loop = () => {
    current = check().finally(() => {
      if (!stopped) {
        timer = setTimeout(loop, renewMs);
        timer.unref?.();
      }
    });
    return current;
  };
  const firstCheck = loop();

  return {
    isLeader: () => leader,
    firstCheck,
    async stop() {
      stopped = true;
      clearTimeout(timer);
      await current.catch(() => {});
      if (leader) {
        await stepDown('shutting down');
        await lock.release().catch(() => {});
      }
    },
  };
}
