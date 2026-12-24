import { MongoMemoryServer } from 'mongodb-memory-server';
import { createClient } from 'redis';

// One MongoDB for the whole run; each test file uses its own database (see helpers/db.js).
let mongo;

/**
 * Redis tests need a real Redis (pub/sub, Lua and the lock cannot be faked honestly). They use
 * TEST_REDIS_URL, or redis://127.0.0.1:6379 if something answers there (`docker compose up -d
 * redis`), and are skipped otherwise. CI sets REDIS_REQUIRED=1 so they can never be skipped there.
 */
async function findRedis() {
  const url = process.env.TEST_REDIS_URL || 'redis://127.0.0.1:6379';
  const client = createClient({
    url,
    socket: { connectTimeout: 1000, reconnectStrategy: false },
  });
  client.on('error', () => {});
  try {
    await client.connect();
    await client.ping();
    return url;
  } catch {
    return '';
  } finally {
    try {
      if (client.isOpen) await client.close();
    } catch {
      client.destroy();
    }
  }
}

export async function setup(project) {
  mongo = await MongoMemoryServer.create();
  project.provide('mongoUri', mongo.getUri());

  const redisUrl = await findRedis();
  if (!redisUrl && process.env.REDIS_REQUIRED === '1') {
    throw new Error('REDIS_REQUIRED=1 but no Redis answered (set TEST_REDIS_URL)');
  }
  if (!redisUrl) console.warn('[tests] No Redis found: Redis tests are skipped');
  project.provide('redisUrl', redisUrl);
}

export async function teardown() {
  await mongo?.stop();
}
