import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { startWsServer, connect, seqsOf, isLive } from './helpers/ws.js';
import { quietLog } from './helpers/redis.js';
import { createApp } from '../src/app.js';
import { ensureTtlIndexes } from '../src/db.js';
import { ensureMatch } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { leaderboard } from '../src/lib/predictions.js';
import { summariesIdle } from '../src/lib/summaries.js';
import {
  archiveCycle,
  archivesIdle,
  resultFromScores,
  setArchivedListener,
} from '../src/lib/archive.js';
import { runCleanup, setCleanupLockFactory, LOCK_NAME } from '../src/jobs/cleanup.js';
import { createMongoLock, withLock } from '../src/jobs/lock.js';
import { startCleanupSchedule } from '../src/jobs/scheduler.js';
import { getHub } from '../src/realtime/hub.js';
import { signToken } from '../src/lib/auth.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { Prediction } from '../src/models/Prediction.js';
import { Chat } from '../src/models/Chat.js';
import { Summary } from '../src/models/Summary.js';
import { MatchArchive } from '../src/models/MatchArchive.js';
import { User } from '../src/models/User.js';

const M = 'm';
const MIN = 60_000;
const app = createApp();
// The fake clock: every run gets now = NOW. Real-time based, so the chat TTL monitor (48 h)
// never removes the seeded rows mid-test.
let NOW;
let seq;
let fan;

const squad = (team) => Array.from({ length: 11 }, (_, i) => `${team} ${i + 1}`);

/**
 * Seeds one cycle straight into the collections: `balls` balls (the first a wicket),
 * `predictions` scored predictions, chat and a summary, all ending `endedMinAgo` before NOW.
 */
async function seedCycle(cycle, { endedMinAgo, balls = 3, predictions = 2, chats = 2 } = {}) {
  const endedAt = NOW - endedMinAgo * MIN;
  const first = seq;
  await Ball.collection.insertMany(
    Array.from({ length: balls }, (_, i) => ({
      matchId: M,
      seq: ++seq,
      cycle,
      innings: 1,
      over: Math.floor(i / 6),
      ballInOver: (i % 6) + 1,
      label: `0.${i + 1}`,
      isLegal: true,
      extra: null,
      runs: i === 0 ? 0 : 1,
      batterRuns: i === 0 ? 0 : 1,
      extrasRuns: 0,
      wicket: i === 0,
      scoreAfter: { runs: i, wickets: 1, overs: `0.${i + 1}` },
      batter: 'Bat A',
      bowler: 'Bowl B',
      createdAt: new Date(endedAt - (balls - i) * 1000),
    })),
  );
  if (predictions) {
    await Prediction.collection.insertMany(
      Array.from({ length: predictions }, (_, over) => ({
        userId: fan._id,
        matchId: M,
        cycle,
        innings: 1,
        over,
        bucket: '0-5',
        points: 10,
        scoredAt: new Date(endedAt),
        createdAt: new Date(endedAt),
      })),
    );
  }
  if (chats) {
    await Chat.collection.insertMany(
      Array.from({ length: chats }, (_, i) => ({
        matchId: M,
        cycle,
        userId: fan._id,
        name: 'Fan',
        text: `msg ${i}`,
        moderatedBy: 'llm',
        createdAt: new Date(endedAt),
      })),
    );
  }
  await Summary.collection.insertOne({
    matchId: M,
    cycle,
    innings: 1,
    battingTeam: 'A',
    runs: balls - 1,
    wickets: 1,
    overs: `0.${balls}`,
    highlights: ['one', 'two', 'three'],
    source: 'template',
    createdAt: new Date(endedAt),
  });
  return { first: first + 1, last: seq };
}

/** Makes `cycle` the live cycle of the match, with lastSeq at the last seeded ball. */
const goLive = (cycle) => Match.updateOne({ _id: M }, { $set: { cycle, lastSeq: seq } });

const countOf = async (cycle) => ({
  balls: await Ball.countDocuments({ matchId: M, cycle }),
  predictions: await Prediction.countDocuments({ matchId: M, cycle }),
  chats: await Chat.countDocuments({ matchId: M, cycle }),
  summaries: await Summary.countDocuments({ matchId: M, cycle }),
});
const none = { balls: 0, predictions: 0, chats: 0, summaries: 0 };

/** Cycles 1-3 finished long ago, 4 ended 10 minutes ago (in its grace period), 5 is live. */
async function seedHistory() {
  await seedCycle(1, { endedMinAgo: 300 });
  await seedCycle(2, { endedMinAgo: 200 });
  await seedCycle(3, { endedMinAgo: 100 });
  await seedCycle(4, { endedMinAgo: 10 });
  await seedCycle(5, { endedMinAgo: 0, predictions: 1 }); // live: balls still coming
  await goLive(5);
}

const run = (options = {}) =>
  runCleanup({ now: NOW, keepCycles: 0, graceMinutes: 30, pauseMs: 0, log: quietLog, ...options });

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  setCleanupLockFactory(null);
  NOW = Date.now();
  seq = 0;
  await ensureMatch({
    id: M,
    title: 'A vs B',
    teams: ['A', 'B'],
    maxOvers: 1,
    squads: { A: squad('A'), B: squad('B') },
  });
  fan = await User.create({ name: 'Fan', email: 'fan@x.io', passwordHash: 'x' });
});
afterEach(() => {
  vi.restoreAllMocks();
  setArchivedListener(null);
});

describe('runCleanup', () => {
  it('deletes old cycles but keeps the live cycle, the kept cycles and the grace-period cycle', async () => {
    await seedHistory();
    const report = await run({ keepCycles: 1 });

    // keep 1 besides the live 5: cycle 4 is kept anyway, 1-3 are candidates.
    expect(report.matches[0].cycles.map((c) => [c.cycle, c.action])).toEqual([
      [1, 'deleted'],
      [2, 'deleted'],
      [3, 'deleted'],
    ]);
    for (const cycle of [1, 2, 3]) expect(await countOf(cycle)).toEqual(none);
    expect(await countOf(4)).toEqual({ balls: 3, predictions: 2, chats: 2, summaries: 1 });
    expect(await countOf(5)).toEqual({ balls: 3, predictions: 1, chats: 2, summaries: 1 });
    expect(report.totals).toEqual({ balls: 9, predictions: 6, chats: 6, summaries: 3 });
    expect(await User.countDocuments()).toBe(1);
  });

  it('waits out the grace period after a cycle ended', async () => {
    await seedHistory();
    const report = await run({ keepCycles: 0 }); // only the live cycle is protected by count
    expect(report.matches[0].cycles.map((c) => [c.cycle, c.action])).toEqual([
      [1, 'deleted'],
      [2, 'deleted'],
      [3, 'deleted'],
      [4, 'kept-grace'],
    ]);
    expect((await countOf(4)).balls).toBe(3);

    // 21 minutes later cycle 4's 30 minutes are up.
    const later = await run({ keepCycles: 0, now: NOW + 21 * MIN });
    expect(later.matches[0].cycles).toEqual([
      expect.objectContaining({ cycle: 4, action: 'deleted' }),
    ]);
    expect(await countOf(4)).toEqual(none);
    expect((await countOf(5)).balls).toBe(3); // still never the live cycle
  });

  it('archives each cycle before deleting it, with what it removed', async () => {
    await seedHistory();
    const archivedAtFirstDelete = [];
    const deleteMany = Ball.deleteMany.bind(Ball);
    vi.spyOn(Ball, 'deleteMany').mockImplementation(async (filter) => {
      const doomed = await Ball.findOne(filter).select('cycle').lean();
      if (doomed) {
        archivedAtFirstDelete.push(
          Boolean(await MatchArchive.exists({ matchId: M, cycle: doomed.cycle })),
        );
      }
      return deleteMany(filter);
    });

    await run({ keepCycles: 1 });
    expect(archivedAtFirstDelete).toEqual([true, true, true]);

    const archive = await MatchArchive.findOne({ matchId: M, cycle: 2 }).lean();
    expect(archive).toMatchObject({
      title: 'A vs B',
      teams: ['A', 'B'],
      innings: [{ innings: 1, battingTeam: 'A', runs: 2, wickets: 1, overs: '0.3' }],
      topScorer: { name: 'Bat A', runs: 2, balls: 3 },
      topWicketTaker: { name: 'Bowl B', wickets: 1, runsConceded: 2 },
      summaries: [{ innings: 1, battingTeam: 'A', highlights: ['one', 'two', 'three'] }],
      leaderboard: [{ rank: 1, name: 'Fan', points: 20, exact: 2, predictions: 2 }],
      counts: { balls: 3, predictions: 2, chats: 2, summaries: 1 },
      removed: { balls: 3, predictions: 2, chats: 2, summaries: 1 },
    });
    expect(archive.purgedAt).toBeInstanceOf(Date);
    expect(archive.endedAt.getTime()).toBe(NOW - 200 * MIN - 1000); // its last ball
  });

  it('deletes nothing when the archive cannot be written', async () => {
    await seedCycle(1, { endedMinAgo: 300 });
    await seedCycle(2, { endedMinAgo: 0 });
    await goLive(2);
    vi.spyOn(MatchArchive, 'create').mockRejectedValue(new Error('disk full'));

    const report = await run();
    expect(report.matches[0].cycles).toEqual([
      { cycle: 1, action: 'archive-failed', error: 'disk full' },
    ]);
    expect(await countOf(1)).toEqual({ balls: 3, predictions: 2, chats: 2, summaries: 1 });
    expect(report.totals).toEqual(none);

    vi.restoreAllMocks(); // the next sweep archives and deletes it
    await run();
    expect(await countOf(1)).toEqual(none);
    expect(await MatchArchive.exists({ matchId: M, cycle: 1 })).toBeTruthy();
  });

  it('never touches the seq counter: the next ball continues from lastSeq', async () => {
    await seedHistory();
    const before = await Match.findById(M).lean();
    await run({ keepCycles: 0, now: NOW + 60 * MIN });
    const after = await Match.findById(M).lean();
    expect(after.lastSeq).toBe(before.lastSeq);
    expect(after.cycle).toBe(5);

    const { ball } = await ingestBall(M, { runs: 4 });
    expect(ball.seq).toBe(before.lastSeq + 1);
    expect(ball.cycle).toBe(5);
  });

  it('dry run counts what would go and changes nothing, not even archives', async () => {
    await seedHistory();
    const report = await run({ keepCycles: 1, dryRun: true });
    expect(report).toMatchObject({ ran: true, dryRun: true });
    expect(report.matches[0].cycles.map((c) => [c.cycle, c.action, c.archived])).toEqual([
      [1, 'would-delete', false],
      [2, 'would-delete', false],
      [3, 'would-delete', false],
    ]);
    expect(report.totals).toEqual({ balls: 9, predictions: 6, chats: 6, summaries: 3 });
    for (const cycle of [1, 2, 3, 4, 5]) expect((await countOf(cycle)).balls).toBe(3);
    expect(await MatchArchive.countDocuments()).toBe(0);
    expect(await Ball.countDocuments({ finishedAt: { $exists: true } })).toBe(0);
  });

  it('runs only once when two runs start together (lock)', async () => {
    await seedHistory();
    const [a, b] = await Promise.all([run({ keepCycles: 1 }), run({ keepCycles: 1 })]);
    expect([a.ran, b.ran].sort()).toEqual([false, true]);
    expect([a, b].find((r) => !r.ran)).toEqual({ ran: false, reason: 'locked', dryRun: false });
    expect([a, b].find((r) => r.ran).totals.balls).toBe(9);
    // Released afterwards: the next run gets the lock.
    expect((await run({ keepCycles: 1 })).ran).toBe(true);
  });

  it('deletes 20000 rows in batches of 5000', async () => {
    await seedCycle(1, { endedMinAgo: 300, balls: 20_000, predictions: 0, chats: 0 });
    await seedCycle(2, { endedMinAgo: 0 });
    await goLive(2);
    const deleteMany = vi.spyOn(Ball, 'deleteMany');

    const report = await run();
    const [row] = report.matches[0].cycles;
    expect(row.counts.balls).toBe(20_000);
    expect(row.batches.balls).toBe(4);
    expect(deleteMany).toHaveBeenCalledTimes(4);
    for (const [filter] of deleteMany.mock.calls) expect(filter._id.$in.length).toBe(5000);
    expect(await Ball.countDocuments({ matchId: M, cycle: 1 })).toBe(0);
    expect(await Ball.countDocuments({ matchId: M, cycle: 2 })).toBe(3);
  }, 60_000);

  it("keeps the live cycle's leaderboard as it was", async () => {
    await seedHistory();
    const before = await leaderboard(M, 5);
    await run({ keepCycles: 0, now: NOW + 60 * MIN });
    expect(await leaderboard(M, 5)).toEqual(before);
    expect(before).toEqual([expect.objectContaining({ name: 'Fan', points: 10 })]);
    expect(await leaderboard(M, 1)).toEqual([]); // the deleted cycle's board is gone
  });
});

describe('archiving', () => {
  const dots = (n, runs = 0) => Array.from({ length: n }, () => ({ runs }));

  it('archives the cycle when the match ends, with its result and summaries', async () => {
    const events = [];
    const off = getHub().subscribe(M, (json) => events.push(JSON.parse(json)));
    const archived = vi.fn();
    setArchivedListener(archived);

    for (const o of [...dots(5, 1), { runs: 0, wicket: true }, ...dots(6)]) await ingestBall(M, o);
    await summariesIdle();
    await archivesIdle();
    off();

    const archive = await MatchArchive.findOne({ matchId: M, cycle: 1 }).lean();
    expect(archive).toMatchObject({
      status: 'completed',
      result: 'A won by 5 runs',
      innings: [
        { innings: 1, battingTeam: 'A', runs: 5, wickets: 1, overs: '1.0' },
        { innings: 2, battingTeam: 'B', runs: 0, wickets: 0, overs: '1.0' },
      ],
      topScorer: { name: 'A 1', runs: expect.any(Number) },
      counts: { balls: 12, predictions: 0, chats: 0, summaries: 2 },
      purgedAt: null,
    });
    expect(archive.summaries.map((s) => s.innings)).toEqual([1, 2]);
    expect(archive.endedAt).toEqual((await Match.findById(M).lean()).completedAt);
    // The TTL backstop starts now: balls carry finishedAt.
    expect(await Ball.countDocuments({ matchId: M, cycle: 1, finishedAt: { $type: 'date' } })).toBe(
      12,
    );
    expect(events.find((e) => e.type === 'archive').archive).toMatchObject({ cycle: 1 });
    expect(archived).toHaveBeenCalledWith(expect.objectContaining({ matchId: M, cycle: 1 }));
  });

  it('is idempotent and refuses the live cycle', async () => {
    await seedCycle(1, { endedMinAgo: 300 });
    await seedCycle(2, { endedMinAgo: 0 });
    await goLive(2);
    const first = await archiveCycle(M, 1);
    const second = await archiveCycle(M, 1);
    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(await MatchArchive.countDocuments()).toBe(1);
    await expect(archiveCycle(M, 2)).rejects.toThrow('still live');
  });

  it('keeps the top 20 of the leaderboard', async () => {
    await seedCycle(1, { endedMinAgo: 300, predictions: 0 });
    await seedCycle(2, { endedMinAgo: 0 });
    await goLive(2);
    const users = await User.insertMany(
      Array.from({ length: 25 }, (_, i) => ({
        name: `U${i}`,
        email: `u${i}@x.io`,
        passwordHash: 'x',
      })),
    );
    await Prediction.insertMany(
      users.map((u, i) => ({
        userId: u._id,
        matchId: M,
        cycle: 1,
        innings: 1,
        over: 0,
        bucket: '0-5',
        points: i,
        scoredAt: new Date(),
      })),
    );
    const { archive } = await archiveCycle(M, 1);
    expect(archive.leaderboard).toHaveLength(20);
    expect(archive.leaderboard[0]).toMatchObject({ rank: 1, name: 'U24', points: 24 });
  });

  it('works out the result from the scores', () => {
    const teams = ['A', 'B'];
    const inn = (runs, wickets, overs) => ({ runs, wickets, overs });
    expect(resultFromScores(teams, [inn(100, 5, '20.0'), inn(101, 3, '18.2')], 20)).toBe(
      'B won by 7 wickets',
    );
    expect(resultFromScores(teams, [inn(100, 5, '20.0'), inn(90, 10, '17.0')], 20)).toBe(
      'A won by 10 runs',
    );
    expect(resultFromScores(teams, [inn(100, 5, '20.0'), inn(100, 6, '20.0')], 20)).toBe(
      'Match tied',
    );
    expect(resultFromScores(teams, [inn(100, 5, '20.0'), inn(50, 2, '10.0')], 20)).toBeNull();
    expect(resultFromScores(teams, [inn(100, 5, '20.0')], 20)).toBeNull();
  });
});

describe('locks', () => {
  it('one holder at a time; only the holder releases; an expired lease is taken over', async () => {
    let t = NOW;
    const now = () => t;
    const a = createMongoLock({ name: 'x', owner: 'a', ttlMs: 1000, now });
    const b = createMongoLock({ name: 'x', owner: 'b', ttlMs: 1000, now });
    expect(await a.acquire()).toBe(true);
    expect(await b.acquire()).toBe(false);
    expect(await b.release()).toBe(false);
    t += 1001;
    expect(await b.acquire()).toBe(true); // a's lease expired
    expect(await a.acquire()).toBe(false);
    expect(await b.release()).toBe(true);
    expect(await a.acquire()).toBe(true);
  });

  it('withLock runs the job only when the lock is free and always releases it', async () => {
    const held = createMongoLock({ name: 'y', owner: 'other' });
    await held.acquire();
    const job = vi.fn(async () => 42);
    expect(await withLock(createMongoLock({ name: 'y', owner: 'me' }), job)).toEqual({
      ran: false,
    });
    expect(job).not.toHaveBeenCalled();
    await held.release();
    const mine = createMongoLock({ name: 'y', owner: 'me' });
    await expect(withLock(mine, async () => Promise.reject(new Error('boom')))).rejects.toThrow(
      'boom',
    );
    expect(await withLock(mine, job)).toEqual({ ran: true, value: 42 }); // released after the throw
  });
});

describe('scheduler', () => {
  const fakeCron = () => {
    const task = { stop: vi.fn(), destroy: vi.fn() };
    return {
      task,
      validate: (expr) => expr.split(' ').length === 5,
      schedule: vi.fn(() => task),
    };
  };

  it('schedules the sweep with node-cron and refuses a bad expression', async () => {
    const cronLib = fakeCron();
    const runJob = vi.fn(async () => {});
    const s = startCleanupSchedule({
      expression: '*/10 * * * *',
      graceMinutes: 30,
      run: runJob,
      cronLib,
    });
    expect(cronLib.schedule).toHaveBeenCalledWith('*/10 * * * *', expect.any(Function), {
      name: 'retention-cleanup',
      noOverlap: true,
    });
    await cronLib.schedule.mock.calls[0][1]();
    expect(runJob).toHaveBeenCalledTimes(1);
    await s.stop();
    expect(cronLib.task.stop).toHaveBeenCalled();

    expect(() =>
      startCleanupSchedule({ expression: 'every day', graceMinutes: 30, cronLib: fakeCron() }),
    ).toThrow('CLEANUP_CRON is not a valid cron expression');
    const off = fakeCron();
    await startCleanupSchedule({ expression: 'off', graceMinutes: 30, cronLib: off }).stop();
    expect(off.schedule).not.toHaveBeenCalled();
  });

  it('runs once more when the grace period after a match is over', async () => {
    vi.useFakeTimers();
    try {
      const runJob = vi.fn(async () => {});
      const s = startCleanupSchedule({ expression: 'off', graceMinutes: 30, run: runJob });
      s.afterMatchEnd();
      await vi.advanceTimersByTimeAsync(30 * MIN);
      expect(runJob).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      expect(runJob).toHaveBeenCalledTimes(1);

      s.afterMatchEnd();
      await s.stop(); // a pending one-off is cancelled on shutdown
      await vi.advanceTimersByTimeAsync(31 * MIN);
      expect(runJob).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('TTL indexes', () => {
  const ttlOf = async (Model, field) => {
    const indexes = await Model.collection.indexes();
    return indexes.find((i) => i.key[field] === 1 && 'expireAfterSeconds' in i)?.expireAfterSeconds;
  };

  it('exist on chat createdAt and on balls and predictions finishedAt', async () => {
    expect(await ttlOf(Chat, 'createdAt')).toBe(48 * 3600);
    expect(await ttlOf(Ball, 'finishedAt')).toBe(24 * 3600);
    expect(await ttlOf(Prediction, 'finishedAt')).toBe(24 * 3600);
  });

  it('follow a changed setting without recreating the index', async () => {
    await ensureTtlIndexes({ chatTtlHours: 12, archivedTtlHours: 6 });
    expect(await ttlOf(Chat, 'createdAt')).toBe(12 * 3600);
    expect(await ttlOf(Ball, 'finishedAt')).toBe(6 * 3600);
    await ensureTtlIndexes({ chatTtlHours: 48, archivedTtlHours: 24 });
    expect(await ttlOf(Chat, 'createdAt')).toBe(48 * 3600);
  });
});

describe('API', () => {
  const admin = async () => {
    const user = await User.create({
      name: 'Admin',
      email: 'admin@x.io',
      passwordHash: 'x',
      role: 'admin',
    });
    return signToken(user);
  };
  const cleanupReq = (token, body) => {
    const req = request(app).post('/api/admin/cleanup').send(body);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };

  it('POST /api/admin/cleanup is admin only and validates dryRun', async () => {
    await cleanupReq(null, { dryRun: true }).expect(401);
    await cleanupReq(signToken(fan), { dryRun: true }).expect(403);
    const token = await admin();
    const bad = await cleanupReq(token, { dryRun: 'yes' }).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    await cleanupReq(token, {}).expect(400);
  });

  it('POST /api/admin/cleanup returns what it would delete, then deletes it', async () => {
    // The route uses the configured retention: keep 1 cycle, 30 min grace, real clock.
    await seedCycle(1, { endedMinAgo: 300 });
    await seedCycle(2, { endedMinAgo: 200 });
    await seedCycle(3, { endedMinAgo: 0 });
    await goLive(3);
    const token = await admin();

    const dry = await cleanupReq(token, { dryRun: true }).expect(200);
    expect(dry.body.cleanup).toMatchObject({
      ran: true,
      dryRun: true,
      totals: { balls: 3, predictions: 2, chats: 2, summaries: 1 },
    });
    expect((await countOf(1)).balls).toBe(3);

    const real = await cleanupReq(token, { dryRun: false }).expect(200);
    expect(real.body.cleanup.totals).toEqual({ balls: 3, predictions: 2, chats: 2, summaries: 1 });
    expect(await countOf(1)).toEqual(none);
    expect((await countOf(2)).balls).toBe(3);
  });

  it('POST /api/admin/cleanup answers 409 while another run holds the lock', async () => {
    const other = createMongoLock({ name: LOCK_NAME, owner: 'other-instance' });
    await other.acquire();
    const res = await cleanupReq(await admin(), { dryRun: true }).expect(409);
    expect(res.body.error.code).toBe('LOCKED');
    await other.release();
  });

  it('GET /api/matches/:id/archives lists finished cycles newest first', async () => {
    await seedCycle(1, { endedMinAgo: 300 });
    await seedCycle(2, { endedMinAgo: 200 });
    await seedCycle(3, { endedMinAgo: 0 });
    await goLive(3);
    await request(app).get(`/api/matches/${M}/archives`).expect(200, { archives: [] });
    await archiveCycle(M, 1);
    await archiveCycle(M, 2);

    const res = await request(app).get(`/api/matches/${M}/archives`).expect(200);
    expect(res.body.archives.map((a) => a.cycle)).toEqual([2, 1]);
    expect(res.body.archives[0]).toMatchObject({
      matchId: M,
      teams: ['A', 'B'],
      innings: [{ battingTeam: 'A', runs: 2, wickets: 1 }],
      counts: { balls: 3 },
    });
    expect(res.body.archives[0]).not.toHaveProperty('_id');
    await request(app).get('/api/matches/nope/archives').expect(404);
  });
});

describe('live feed after a cleanup', () => {
  let srv;
  beforeAll(async () => {
    srv = await startWsServer({ heartbeatMs: 60_000 });
  });
  afterAll(() => srv.close());

  it('a client with an old since gets the remaining balls in order, then live balls', async () => {
    await seedCycle(1, { endedMinAgo: 300 });
    const kept = await seedCycle(2, { endedMinAgo: 200 });
    const live = await seedCycle(3, { endedMinAgo: 0 });
    await goLive(3);
    await run({ keepCycles: 1 }); // deletes cycle 1 (seq 1-3)

    const c = connect(srv.url, { matchId: M, since: 0 });
    await c.waitFor(isLive, 5000, 'live');
    const expected = Array.from({ length: live.last - kept.first + 1 }, (_, i) => kept.first + i);
    expect(seqsOf(c.messages)).toEqual(expected); // 4..9: starts at the first kept cycle

    await ingestBall(M, { runs: 1 });
    await c.waitFor((m) => seqsOf(m).includes(live.last + 1), 5000, 'next ball');
    expect(seqsOf(c.messages).at(-1)).toBe(live.last + 1);
    c.close();
  });
});

describe('mongoose connection', () => {
  it('uses the locks collection for the MongoDB lock', async () => {
    const lock = createMongoLock({ name: 'z', owner: 'me' });
    await lock.acquire();
    const doc = await mongoose.connection.collection('locks').findOne({ _id: 'z' });
    expect(doc).toMatchObject({ owner: 'me', expiresAt: expect.any(Date) });
    await lock.release();
  });
});
