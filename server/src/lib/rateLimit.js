import { randomUUID } from 'node:crypto';
import { evalScript } from '../redis/connection.js';

/**
 * Sliding-window rate limiter: at most `limit` hits per `windowMs` per key.
 * hit(key) resolves to { allowed: true } or { allowed: false, retryAfterSec }.
 *
 * Kept in memory by default. useRedis() moves the window to Redis, so all server instances share
 * it (a user cannot get 5 messages per instance). Callers always `await hit()`.
 */
export function createRateLimiter({ limit, windowMs, name = 'default', now = () => Date.now() }) {
  const memory = createMemoryWindow({ limit, windowMs, now });
  let backend = memory;

  return {
    hit: (key) => backend.hit(key),
    useRedis({ client, prefix = '' }, log = console) {
      backend = createRedisWindow({
        client,
        limit,
        windowMs,
        keyPrefix: `${prefix}rl:${name}:`,
        log,
      });
    },
    useMemory() {
      backend = memory;
    },
    /** Tests only (memory backend): replace the clock. */
    setClock: (fn) => memory.setClock(fn),
    reset: () => memory.reset(),
  };
}

function createMemoryWindow({ limit, windowMs, now }) {
  const hits = new Map(); // key -> ascending timestamps inside the window
  let clock = now;
  return {
    hit(key) {
      const t = clock();
      const recent = (hits.get(key) ?? []).filter((ts) => ts > t - windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { allowed: false, retryAfterSec: retryAfter(recent[0] + windowMs - t) };
      }
      recent.push(t);
      hits.set(key, recent);
      return { allowed: true };
    },
    setClock(fn) {
      clock = fn;
    },
    reset() {
      hits.clear();
      clock = now;
    },
  };
}

const retryAfter = (ms) => Math.max(1, Math.ceil(ms / 1000));

// One sorted set per key: members are hits, scores their time in ms. Atomic, and it uses
// Redis's clock so instances with different clocks agree.
// Returns 0 when allowed, otherwise the ms until the oldest hit leaves the window.
const SLIDING_WINDOW = `
local t = redis.call('TIME')
local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local window = tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[1]) then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  return math.max(1, tonumber(oldest[2]) + window - now)
end
redis.call('ZADD', KEYS[1], now, ARGV[3])
redis.call('PEXPIRE', KEYS[1], window)
return 0
`;

function createRedisWindow({ client, limit, windowMs, keyPrefix, log }) {
  return {
    async hit(key) {
      try {
        const waitMs = Number(
          await evalScript(
            client,
            SLIDING_WINDOW,
            [keyPrefix + key],
            [limit, windowMs, randomUUID()],
          ),
        );
        return waitMs === 0
          ? { allowed: true }
          : { allowed: false, retryAfterSec: retryAfter(waitMs) };
      } catch (err) {
        // Fail open: a Redis hiccup should not take chat down. Moderation still runs.
        log.warn(`[rate limit] Redis unavailable, allowing: ${err.message}`);
        return { allowed: true };
      }
    },
  };
}
