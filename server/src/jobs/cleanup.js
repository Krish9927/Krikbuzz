import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { Prediction } from '../models/Prediction.js';
import { Chat } from '../models/Chat.js';
import { Summary } from '../models/Summary.js';
import { MatchArchive } from '../models/MatchArchive.js';
import { archiveCycle, cycleCounts } from '../lib/archive.js';
import { getLeaderboardStore } from '../lib/predictions.js';
import { retentionConfig } from '../config.js';
import { createMongoLock, withLock } from './lock.js';

/** Documents deleted per batch. Each batch is one indexed find plus one deleteMany by _id. */
export const BATCH_SIZE = 5000;
/** Pause between batches, so a big cleanup never hogs MongoDB. */
export const BATCH_PAUSE_MS = 25;
export const LOCK_NAME = 'cleanup';
export const LOCK_TTL_MS = 10 * 60_000;

// What a cycle is made of, in deletion order. Matches and users are never touched: the match
// document holds lastSeq, the seq counter, which must keep increasing.
const COLLECTIONS = [
  ['balls', Ball],
  ['predictions', Prediction],
  ['chats', Chat],
  ['summaries', Summary],
];
const zero = () => ({ balls: 0, predictions: 0, chats: 0, summaries: 0 });

let lockFactory = (owner) => createMongoLock({ name: LOCK_NAME, owner, ttlMs: LOCK_TTL_MS });
/** index.js swaps in the Redis lock when REDIS_URL is set. Pass null for the MongoDB default. */
export const setCleanupLockFactory = (factory) => {
  lockFactory =
    factory ?? ((owner) => createMongoLock({ name: LOCK_NAME, owner, ttlMs: LOCK_TTL_MS }));
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Deletes every document matching `filter` in batches of `size`. Returns { deleted, batches }. */
export async function deleteInBatches(
  Model,
  filter,
  { size = BATCH_SIZE, pauseMs = BATCH_PAUSE_MS } = {},
) {
  let deleted = 0;
  let batches = 0;
  for (;;) {
    const ids = (await Model.find(filter).select('_id').limit(size).lean()).map((d) => d._id);
    if (ids.length === 0) break;
    const res = await Model.deleteMany({ _id: { $in: ids } });
    deleted += res.deletedCount;
    batches += 1;
    if (ids.length < size) break;
    await sleep(pauseMs);
  }
  return { deleted, batches };
}

/** Cycles below `below` that still have balls, predictions, chat or summaries. */
async function oldCycles(matchId, below) {
  const filter = { matchId, cycle: { $lt: below } };
  const lists = await Promise.all(COLLECTIONS.map(([, Model]) => Model.distinct('cycle', filter)));
  return [...new Set(lists.flat())].filter(Number.isInteger).sort((a, b) => a - b);
}

async function lastBallAt(matchId, cycle) {
  const ball = await Ball.findOne({ matchId, cycle }).sort({ seq: -1 }).select('createdAt').lean();
  return ball?.createdAt ?? null;
}

/**
 * One old cycle: wait out the grace period, archive (if not yet), then delete. Nothing is deleted
 * unless the archive is stored. Returns a report row.
 */
async function cleanCycle(matchId, cycle, ctx) {
  const { dryRun, now, graceMs, batch, log } = ctx;
  let archive = await MatchArchive.findOne({ matchId, cycle }).lean();
  const endedAt = archive?.endedAt ?? (await lastBallAt(matchId, cycle));
  if (endedAt && now - new Date(endedAt).getTime() < graceMs) {
    return { cycle, action: 'kept-grace', endedAt };
  }
  if (dryRun) {
    return {
      cycle,
      action: 'would-delete',
      archived: Boolean(archive),
      counts: await cycleCounts(matchId, cycle),
    };
  }

  if (!archive) {
    try {
      ({ archive } = await archiveCycle(matchId, cycle, { now: new Date(now) }));
    } catch (err) {
      log.error(
        `[cleanup] ${matchId} cycle ${cycle}: archive failed, nothing deleted: ${err.message}`,
      );
      return { cycle, action: 'archive-failed', error: err.message };
    }
  }

  const counts = zero();
  const batches = zero();
  for (const [name, Model] of COLLECTIONS) {
    const r = await deleteInBatches(Model, { matchId, cycle }, batch);
    counts[name] = r.deleted;
    batches[name] = r.batches;
  }
  const store = getLeaderboardStore();
  const redisKeys = store
    ? await store.clear(matchId, cycle).catch((err) => {
        log.error(`[cleanup] ${matchId} cycle ${cycle}: Redis keys not removed: ${err.message}`);
        return 0;
      })
    : 0;
  await MatchArchive.updateOne(
    { matchId, cycle },
    { $set: { purgedAt: new Date(now), removed: counts } },
  );
  log.log(
    `[cleanup] ${matchId} cycle ${cycle}: deleted balls ${counts.balls}, predictions ` +
      `${counts.predictions}, chats ${counts.chats}, summaries ${counts.summaries}` +
      (store ? `, redis keys ${redisKeys}` : ''),
  );
  return { cycle, action: 'deleted', counts, batches };
}

/**
 * The retention sweep. For every match, deletes the balls, predictions, chat and summaries of
 * cycles older than the live one by more than keepCycles, once graceMinutes have passed since
 * the cycle ended, archiving each cycle first. Never touches the live cycle, matches or users.
 * Runs under a distributed lock, so with several instances only one sweeps at a time.
 *
 * dryRun: count what would go, change nothing (not even archives).
 * Returns { ran: false, reason: 'locked' } or
 *   { ran: true, dryRun, matches: [{ matchId, currentCycle, cycles: [report rows] }], totals }.
 */
export async function runCleanup({
  dryRun = false,
  now = Date.now(),
  keepCycles,
  graceMinutes,
  batchSize = BATCH_SIZE,
  pauseMs = BATCH_PAUSE_MS,
  owner = `${hostname()}-${process.pid}-${randomUUID()}`,
  log = console,
} = {}) {
  const settings = retentionConfig();
  const keep = keepCycles ?? settings.keepCycles;
  const ctx = {
    dryRun,
    now,
    graceMs: (graceMinutes ?? settings.graceMinutes) * 60_000,
    batch: { size: batchSize, pauseMs },
    log,
  };

  const outcome = await withLock(lockFactory(owner), async () => {
    const totals = zero();
    const report = [];
    const matches = await Match.find().select('_id cycle').sort({ _id: 1 }).lean();
    for (const m of matches) {
      // c < m.cycle - keep, and keep >= 0, so the live cycle (m.cycle) is never a candidate.
      const below = m.cycle - Math.max(0, keep);
      const cycles = [];
      for (const cycle of await oldCycles(m._id, below)) {
        const row = await cleanCycle(m._id, cycle, ctx);
        if (row.counts) for (const k of Object.keys(totals)) totals[k] += row.counts[k];
        cycles.push(row);
      }
      if (!dryRun)
        await getLeaderboardStore()
          ?.clearLegacy?.(m._id)
          .catch(() => {});
      report.push({ matchId: m._id, currentCycle: m.cycle, cycles });
    }
    log.log(
      `[cleanup] ${dryRun ? 'dry run, would delete' : 'deleted'}: balls ${totals.balls}, ` +
        `predictions ${totals.predictions}, chats ${totals.chats}, summaries ${totals.summaries}`,
    );
    return { ran: true, dryRun, matches: report, totals };
  });

  if (!outcome.ran) {
    log.log('[cleanup] another instance is running the cleanup, skipped');
    return { ran: false, reason: 'locked', dryRun };
  }
  return outcome.value;
}
