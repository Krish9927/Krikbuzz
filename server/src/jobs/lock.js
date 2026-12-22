import mongoose from 'mongoose';
import { createLeaderLock } from '../sim/leader.js';

/**
 * A lease in MongoDB, for when there is no Redis: one document per lock name in `locks`,
 * { _id: name, owner, expiresAt }. acquire() takes it when it is free or expired, in one atomic
 * findOneAndUpdate; while someone else holds it, the upsert collides on _id (duplicate key) and
 * acquire() returns false. Only the owner can release it. If the holder dies, it expires.
 */
export function createMongoLock({ name, owner, ttlMs = 10 * 60_000, now = () => Date.now() }) {
  const locks = () => mongoose.connection.collection('locks');
  return {
    name,
    owner,
    async acquire() {
      const t = now();
      try {
        const doc = await locks().findOneAndUpdate(
          { _id: name, $or: [{ expiresAt: { $lte: new Date(t) } }, { owner }] },
          { $set: { owner, expiresAt: new Date(t + ttlMs) } },
          { upsert: true, returnDocument: 'after' },
        );
        return doc?.owner === owner;
      } catch (err) {
        if (err.code === 11000) return false; // held by someone else, not expired
        throw err;
      }
    },
    async release() {
      const { deletedCount } = await locks().deleteOne({ _id: name, owner });
      return deletedCount === 1;
    },
  };
}

/** The same lease in Redis (SET NX PX, compare-and-delete), reusing the simulator's leader lock. */
export function createRedisLock({ client, prefix = '', name, owner, ttlMs = 10 * 60_000 }) {
  const lock = createLeaderLock({ client, key: `${prefix}lock:${name}`, id: owner, ttlMs });
  return { name, owner, acquire: lock.acquire, release: lock.release };
}

/**
 * Runs fn only if `lock` can be acquired, and releases it afterwards.
 * Returns { ran: true, value } or { ran: false } when another run holds the lock.
 */
export async function withLock(lock, fn) {
  if (!(await lock.acquire())) return { ran: false };
  try {
    return { ran: true, value: await fn() };
  } finally {
    await lock.release().catch(() => {}); // it expires anyway
  }
}
