import { createClient } from 'redis';

/**
 * Two connections: `client` for commands and publishing, and `subscriber`, which a
 * SUBSCRIBE puts into pub/sub mode (it can no longer run other commands).
 * `prefix` goes in front of every key and channel, so several apps or test runs can share
 * one Redis.
 */
export async function connectRedis({ url, prefix = '', log = console, startupRetries = 3 }) {
  // Once connected, keep reconnecting (Redis restarts are survivable). Before the first connect,
  // give up after a few tries so a missing Redis fails the boot with a clear error, not a hang.
  let connected = false;
  const client = createClient({
    url,
    socket: {
      reconnectStrategy: (retries, cause) =>
        !connected && retries >= startupRetries
          ? new Error(
              `Redis is not reachable at ${url} (${cause?.message ?? 'no answer'}). ` +
                'Start it with `npm run redis:up`, or leave REDIS_URL empty to run without Redis.',
            )
          : Math.min(100 * 2 ** retries, 3000),
    },
  });
  client.on('error', (err) => log.error(`[redis] ${err.message}`));
  await client.connect();
  connected = true;
  const subscriber = client.duplicate();
  subscriber.on('error', (err) => log.error(`[redis subscriber] ${err.message}`));
  await subscriber.connect();
  return {
    client,
    subscriber,
    prefix,
    async close() {
      await Promise.allSettled([subscriber.close(), client.close()]);
    },
  };
}

/** Runs a Lua script with EVAL. Scripts here are tiny, so caching with EVALSHA is not worth it. */
export const evalScript = (client, script, keys, args = []) =>
  client.sendCommand(['EVAL', script, String(keys.length), ...keys, ...args.map(String)]);
