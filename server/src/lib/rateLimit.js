/**
 * Sliding-window rate limiter kept in memory: at most `limit` hits per `windowMs` per key.
 * hit(key) returns { allowed: true } or { allowed: false, retryAfterSec }.
 * (In-process only; a shared store comes with the Redis branch.)
 */
export function createRateLimiter({ limit, windowMs, now = () => Date.now() }) {
  const hits = new Map(); // key -> ascending timestamps inside the window
  let clock = now;

  return {
    hit(key) {
      const t = clock();
      const recent = (hits.get(key) ?? []).filter((ts) => ts > t - windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        const retryAfterMs = recent[0] + windowMs - t;
        return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
      }
      recent.push(t);
      hits.set(key, recent);
      return { allowed: true };
    },
    /** Tests only: replace the clock. */
    setClock(fn) {
      clock = fn;
    },
    reset() {
      hits.clear();
      clock = now;
    },
  };
}
