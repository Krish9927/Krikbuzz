import { randomUUID } from 'node:crypto';
import { inject } from 'vitest';
import { connectRedis } from '../../src/redis/connection.js';

/** The test Redis URL, or '' when none is running (Redis suites skip themselves). */
export const redisUrl = () => inject('redisUrl');

export const quietLog = { log() {}, warn() {}, error() {} };

/**
 * Connects with a fresh key/channel prefix, so test files never see each other's data.
 * Pass the same prefix to simulate a second server instance on the same Redis.
 */
export async function startRedis(prefix = `test-${randomUUID()}:`) {
  const redis = await connectRedis({ url: redisUrl(), prefix, log: quietLog });
  return {
    ...redis,
    /** Deletes every key under the prefix, then disconnects. */
    async cleanup() {
      await deleteKeys(redis.client, `${prefix}*`);
      await redis.close();
    },
  };
}

export async function deleteKeys(client, pattern) {
  let cursor = '0';
  do {
    const [next, keys] = await client.sendCommand([
      'SCAN',
      cursor,
      'MATCH',
      pattern,
      'COUNT',
      '200',
    ]);
    if (keys.length) await client.del(keys);
    cursor = String(next);
  } while (cursor !== '0');
}
