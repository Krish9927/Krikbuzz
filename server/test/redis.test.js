import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { redisUrl, startRedis, quietLog } from './helpers/redis.js';
import { createRedisHub } from '../src/realtime/redisHub.js';
import { createRateLimiter } from '../src/lib/rateLimit.js';
import { createRedisLeaderboard } from '../src/redis/leaderboard.js';
import { createLeaderLock, runLeadership } from '../src/sim/leader.js';
import {
  leaderboard,
  rebuildLeaderboard,
  scoreOver,
  setLeaderboardStore,
} from '../src/lib/predictions.js';
import { ensureMatch } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { Prediction } from '../src/models/Prediction.js';
import { User } from '../src/models/User.js';
import { Match } from '../src/models/Match.js';
import { MatchArchive } from '../src/models/MatchArchive.js';
import { runCleanup, setCleanupLockFactory, LOCK_NAME } from '../src/jobs/cleanup.js';
import { createRedisLock } from '../src/jobs/lock.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitUntil = async (fn, timeoutMs = 3000) => {
  const end = Date.now() + timeoutMs;
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(20);
  }
};

// ---- Without Redis: failure behaviour ------------------------------------------------

describe('rate limiter on a failing Redis', () => {
  it('fails open (allows) and logs', async () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 1000, name: 'x' });
    const log = { warn: vi.fn() };
    limiter.useRedis({ client: { sendCommand: () => Promise.reject(new Error('down')) } }, log);
    expect(await limiter.hit('k')).toEqual({ allowed: true });
    expect(await limiter.hit('k')).toEqual({ allowed: true });
    expect(log.warn).toHaveBeenCalledWith('[rate limit] Redis unavailable, allowing: down');
  });
});

describe('runLeadership without Redis', () => {
  const fakeLock = (impl) => ({ key: 'k', id: 'me', ...impl });

  it('steps down at once when Redis becomes unreachable', async () => {
    let up = true;
    const lock = fakeLock({
      acquire: async () => true,
      renew: async () => {
        if (!up) throw new Error('ECONNREFUSED');
        return true;
      },
      release: async () => true,
    });
    const onElected = vi.fn();
    const onDemoted = vi.fn();
    const l = runLeadership({ lock, renewMs: 20, onElected, onDemoted, log: quietLog });
    await l.firstCheck;
    expect(l.isLeader()).toBe(true);
    up = false;
    await waitUntil(() => !l.isLeader());
    expect(onDemoted).toHaveBeenCalledTimes(1);
    await l.stop();
    expect(onDemoted).toHaveBeenCalledTimes(1); // not again: it was no longer leader
  });

  it('releases the lock on stop when leading', async () => {
    const release = vi.fn(async () => true);
    const lock = fakeLock({ acquire: async () => true, renew: async () => true, release });
    const l = runLeadership({ lock, renewMs: 1000, log: quietLog });
    await l.firstCheck;
    await l.stop();
    expect(release).toHaveBeenCalled();
    expect(l.isLeader()).toBe(false);
  });
});

// ---- With a real Redis ------------------------------------------------------------------

describe.skipIf(!redisUrl())('with Redis', () => {
  let a; // "instance A"
  let b; // "instance B", same Redis, same prefix
  beforeAll(async () => {
    await startDb();
    a = await startRedis();
    b = await startRedis(a.prefix);
  });
  afterAll(async () => {
    setLeaderboardStore(null);
    await b?.close();
    await a?.cleanup();
    await stopDb();
  });

  describe('Redis hub', () => {
    it('delivers a message published on one instance once to subscribers on every instance', async () => {
      const hubA = createRedisHub(a);
      const hubB = createRedisHub(b);
      const gotA = [];
      const gotB = [];
      const gotB2 = [];
      const offA = hubA.subscribe('m1', (j) => gotA.push(j));
      const offB = hubB.subscribe('m1', (j) => gotB.push(j));
      const offB2 = hubB.subscribe('m1', (j) => gotB2.push(j)); // second socket, same instance
      await Promise.all([offA.ready, offB.ready, offB2.ready]);

      hubA.publish('m1', '{"n":1}');
      hubB.publish('m1', '{"n":2}');
      hubA.publish('other', '{"n":3}');
      await waitUntil(() => gotA.length === 2 && gotB.length === 2 && gotB2.length === 2);
      await sleep(100); // nothing more arrives
      // Each message exactly once everywhere. Two publishers on different connections have no
      // order between them (in the app only the leader publishes balls, on one connection).
      for (const got of [gotA, gotB, gotB2])
        expect([...got].sort()).toEqual(['{"n":1}', '{"n":2}']);

      // Messages from one publisher keep their order.
      const ordered = [];
      const offO = hubB.subscribe('m4', (j) => ordered.push(j));
      await offO.ready;
      for (let i = 0; i < 20; i++) hubA.publish('m4', String(i));
      await waitUntil(() => ordered.length === 20);
      expect(ordered).toEqual(Array.from({ length: 20 }, (_, i) => String(i)));
      offO();

      offB();
      offB2();
      offA();
      await sleep(100);
      const channels = await a.client.sendCommand(['PUBSUB', 'CHANNELS', `${a.prefix}match:*`]);
      expect(channels).toEqual([]); // the last local unsubscribe left the Redis channel
    });

    it('keeps a re-subscription made while the previous unsubscribe is still pending', async () => {
      const hub = createRedisHub(a);
      const got = [];
      const off1 = hub.subscribe('m3', () => {});
      off1(); // last listener gone: an UNSUBSCRIBE is queued behind the SUBSCRIBE
      const off2 = hub.subscribe('m3', (j) => got.push(j)); // a socket joins right away
      await off2.ready;
      await sleep(100);
      createRedisHub(b).publish('m3', 'still here');
      await waitUntil(() => got.length === 1);
      off2();
    });

    it('publishes on "<prefix>match:<id>"', async () => {
      const seen = [];
      await b.subscriber.subscribe(`${a.prefix}match:m2`, (j) => seen.push(j));
      createRedisHub(a).publish('m2', 'x');
      await waitUntil(() => seen.length === 1);
      await b.subscriber.unsubscribe(`${a.prefix}match:m2`);
    });
  });

  describe('Redis rate limiter', () => {
    it('shares one sliding window between instances', async () => {
      const name = `chat-${randomUUID()}`;
      const onA = createRateLimiter({ limit: 3, windowMs: 800, name });
      const onB = createRateLimiter({ limit: 3, windowMs: 800, name });
      onA.useRedis(a);
      onB.useRedis(b);

      expect(await onA.hit('u1')).toEqual({ allowed: true });
      expect(await onB.hit('u1')).toEqual({ allowed: true });
      expect(await onA.hit('u1')).toEqual({ allowed: true });
      expect(await onB.hit('u1')).toEqual({ allowed: false, retryAfterSec: 1 });
      expect(await onA.hit('u2')).toEqual({ allowed: true }); // per key
      await sleep(850);
      expect(await onB.hit('u1')).toEqual({ allowed: true }); // window slid
    });
  });

  describe('Redis leaderboard', () => {
    const M = 'lb';
    let store;
    let users;
    beforeEach(async () => {
      await clearDb();
      store = createRedisLeaderboard(a);
      await store.clear(M, 1);
      await store.clear(M, 2);
      users = await User.create(
        ['Bea', 'Ann', 'Cid'].map((name) => ({ name, email: `${name}@x.io`, passwordHash: 'x' })),
      );
    });

    it('ignores adds until rebuilt, then ranks points, exact hits, then name', async () => {
      const [bea, ann, cid] = users.map((u) => u._id.toString());
      expect(await store.add(M, 1, bea, 10, true)).toBe(false);
      expect(await store.top(M, 1, 100)).toBeNull();

      await store.rebuild(M, 1, [{ userId: bea, points: 10, exact: 1, predictions: 1 }]);
      expect(await store.add(M, 1, ann, 10, true)).toBe(true);
      expect(await store.add(M, 1, cid, 3, false)).toBe(true);
      expect(await store.add(M, 1, cid, 10, true)).toBe(true);
      expect(await store.top(M, 1, 100)).toEqual([
        { userId: cid, points: 13, exact: 1, predictions: 2 },
        // Bea and Ann tie on score; Redis orders ties by member, leaderboard() re-sorts by name.
        expect.objectContaining({ points: 10, exact: 1, predictions: 1 }),
        expect.objectContaining({ points: 10, exact: 1, predictions: 1 }),
      ]);

      setLeaderboardStore(store);
      const rows = await leaderboard(M, 1);
      expect(rows.map((r) => [r.rank, r.name, r.points])).toEqual([
        [1, 'Cid', 13],
        [2, 'Ann', 10],
        [2, 'Bea', 10],
      ]);
      setLeaderboardStore(null);
    });

    it('matches the MongoDB leaderboard after rebuild and scoring through scoreOver', async () => {
      await ensureMatch({ id: M, title: 'LB', teams: ['A', 'B'], maxOvers: 20 });
      const predict = (user, over, bucket) =>
        Prediction.create({ matchId: M, cycle: 1, innings: 1, over, userId: user._id, bucket });

      await predict(users[0], 0, '0-5');
      await predict(users[1], 0, '11+');
      for (let i = 0; i < 6; i++) await ingestBall(M, { runs: 1 }); // over 0: 6 runs -> 6-10, scored
      const fromDb = await leaderboard(M, 1);

      setLeaderboardStore(store);
      await rebuildLeaderboard(M); // the current cycle, 1
      expect(await leaderboard(M, 1)).toEqual(fromDb);

      await predict(users[2], 1, '6-10');
      await predict(users[0], 1, '6-10');
      for (let i = 0; i < 6; i++) await ingestBall(M, { runs: 1 }); // over 1 scored into Redis
      const fromRedis = await leaderboard(M, 1);
      setLeaderboardStore(null);
      expect(fromRedis).toEqual(await leaderboard(M, 1)); // same as a fresh MongoDB aggregate
      expect(fromRedis[0]).toMatchObject({ name: 'Bea', points: 13, predictions: 2 });
      expect(await scoreOver({ matchId: M, cycle: 1, innings: 1, over: 1 })).toBe(0); // idempotent
    });
  });

  describe('Redis leaderboard per cycle', () => {
    const M = 'lbc';
    it('keeps cycles apart, clears one cycle, and removes the old all-cycles keys', async () => {
      const store = createRedisLeaderboard(a);
      await store.rebuild(M, 1, [{ userId: 'u1', points: 10, exact: 1, predictions: 1 }]);
      await store.rebuild(M, 2, []);
      expect(await store.add(M, 2, 'u2', 3, false)).toBe(true);
      expect(await store.top(M, 1, 10)).toEqual([
        { userId: 'u1', points: 10, exact: 1, predictions: 1 },
      ]);
      expect(await store.top(M, 2, 10)).toEqual([
        { userId: 'u2', points: 3, exact: 0, predictions: 1 },
      ]);

      expect(await store.clear(M, 1)).toBe(3);
      expect(await store.top(M, 1, 10)).toBeNull();
      expect(await store.top(M, 2, 10)).toHaveLength(1);

      await a.client.set(`${a.prefix}lb:${M}`, 'x');
      await a.client.set(`${a.prefix}lb:${M}:built`, '1');
      expect(await store.clearLegacy(M)).toBe(2);
      expect(await store.top(M, 2, 10)).toHaveLength(1); // the per-cycle keys survive
      await store.clear(M, 2);
    });
  });

  describe('retention cleanup with Redis', () => {
    const M = 'ret';
    afterEach(() => {
      setLeaderboardStore(null);
      setCleanupLockFactory(null);
    });

    it("removes a deleted cycle's leaderboard keys and keeps the live cycle's", async () => {
      await clearDb();
      await ensureMatch({ id: M, title: 'R', teams: ['A', 'B'], maxOvers: 20 });
      const [user] = await User.create([{ name: 'Ann', email: 'ann@r.io', passwordHash: 'x' }]);
      await Prediction.create(
        [1, 2].map((cycle) => ({
          matchId: M,
          cycle,
          innings: 1,
          over: 0,
          userId: user._id,
          bucket: '0-5',
          points: 10,
          scoredAt: new Date(Date.now() - 3 * 3600_000),
        })),
      );
      await Match.updateOne({ _id: M }, { $set: { cycle: 2 } });
      const store = createRedisLeaderboard(a);
      setLeaderboardStore(store);
      await rebuildLeaderboard(M, 1);
      await rebuildLeaderboard(M, 2);
      expect(await store.top(M, 1, 10)).toHaveLength(1);

      const report = await runCleanup({
        keepCycles: 0,
        graceMinutes: 0,
        pauseMs: 0,
        log: quietLog,
      });
      expect(report.totals.predictions).toBe(1);
      expect(await MatchArchive.exists({ matchId: M, cycle: 1 })).toBeTruthy();
      expect(await store.top(M, 1, 10)).toBeNull(); // cycle 1's keys are gone
      expect(await leaderboard(M, 2)).toEqual([
        expect.objectContaining({ name: 'Ann', points: 10 }),
      ]);
    });

    it('two instances: only one runs the cleanup (SET NX PX lock)', async () => {
      const instances = [a, b];
      let n = 0;
      setCleanupLockFactory((owner) =>
        createRedisLock({ ...instances[n++ % 2], name: LOCK_NAME, owner, ttlMs: 60_000 }),
      );
      const runs = await Promise.all([
        runCleanup({ dryRun: true, log: quietLog }),
        runCleanup({ dryRun: true, log: quietLog }),
      ]);
      expect(runs.map((r) => r.ran).sort()).toEqual([false, true]);
      expect(await a.client.exists(`${a.prefix}lock:${LOCK_NAME}`)).toBe(0); // released
    });
  });

  describe('leader lock', () => {
    it('only one holder; only the holder can renew or release; takeover after expiry', async () => {
      const key = `${a.prefix}lock:${randomUUID()}`;
      const lockA = createLeaderLock({ client: a.client, key, id: 'A', ttlMs: 300 });
      const lockB = createLeaderLock({ client: b.client, key, id: 'B', ttlMs: 300 });

      expect(await lockA.acquire()).toBe(true);
      expect(await lockB.acquire()).toBe(false);
      expect(await lockB.renew()).toBe(false);
      expect(await lockB.release()).toBe(false);
      expect(await lockA.holder()).toBe('A');

      await sleep(200);
      expect(await lockA.renew()).toBe(true); // renewed before expiry
      await sleep(200);
      expect(await lockB.acquire()).toBe(false); // still A's (would have expired without renew)

      await sleep(350); // A stops renewing: the lease runs out
      expect(await lockB.acquire()).toBe(true);
      expect(await lockA.renew()).toBe(false);
      expect(await lockB.release()).toBe(true);
      expect(await lockA.acquire()).toBe(true);
      await lockA.release();
    });

    it('elects exactly one of two instances and hands over when the leader stops', async () => {
      const key = `${a.prefix}lock:${randomUUID()}`;
      const elected = [];
      const run = (redis, id) =>
        runLeadership({
          lock: createLeaderLock({ client: redis.client, key, id, ttlMs: 1000 }),
          renewMs: 50,
          onElected: () => elected.push(id),
          log: quietLog,
        });
      const la = run(a, 'A');
      await la.firstCheck;
      const lb = run(b, 'B');
      await lb.firstCheck;
      await sleep(200);
      expect([la.isLeader(), lb.isLeader()]).toEqual([true, false]);
      expect(elected).toEqual(['A']);

      await la.stop(); // releases: B takes over on its next check, not after the TTL
      await waitUntil(() => lb.isLeader(), 500);
      expect(elected).toEqual(['A', 'B']);
      await lb.stop();
    });
  });
});
