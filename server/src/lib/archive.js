import { Match } from '../models/Match.js';
import { Ball } from '../models/Ball.js';
import { Prediction } from '../models/Prediction.js';
import { Chat } from '../models/Chat.js';
import { Summary } from '../models/Summary.js';
import { MatchArchive } from '../models/MatchArchive.js';
import { leaderboard } from './predictions.js';
import { getHub } from '../realtime/hub.js';

/** Leaderboard rows kept in an archive. */
export const ARCHIVE_LEADERBOARD = 20;
const BALLS_PER_OVER = 6;
const MAX_WICKETS = 10;

export class ArchiveError extends Error {}

/** The JSON shape of an archive (GET /api/matches/:id/archives, the `archive` event). */
export function archiveJson(a) {
  return {
    matchId: a.matchId,
    cycle: a.cycle,
    title: a.title,
    teams: a.teams,
    status: a.status,
    result: a.result,
    endedAt: a.endedAt,
    innings: a.innings,
    topScorer: a.topScorer,
    topWicketTaker: a.topWicketTaker,
    summaries: a.summaries,
    leaderboard: a.leaderboard,
    counts: a.counts,
    purgedAt: a.purgedAt,
  };
}

const legalBallsOf = (overs) => {
  const [o, b] = String(overs ?? '0.0')
    .split('.')
    .map(Number);
  return o * BALLS_PER_OVER + (b || 0);
};

/**
 * The result from the final scores, for a cycle archived after the match document moved on to
 * the next cycle (normally the archive is written at the end and the match's own result is used).
 * null when the chase had not finished, i.e. the cycle was reset before the end.
 */
export function resultFromScores(teams, innings, maxOvers) {
  const [first, second] = [innings[0], innings[1]];
  if (!first || !second) return null;
  const target = first.runs + 1;
  const chaseOver =
    second.runs >= target ||
    second.wickets >= MAX_WICKETS ||
    legalBallsOf(second.overs) >= maxOvers * BALLS_PER_OVER;
  if (!chaseOver) return null;
  if (second.runs >= target) {
    const left = MAX_WICKETS - second.wickets;
    return `${teams[1]} won by ${left} wicket${left === 1 ? '' : 's'}`;
  }
  if (second.runs === target - 1) return 'Match tied';
  const margin = target - 1 - second.runs;
  return `${teams[0]} won by ${margin} run${margin === 1 ? '' : 's'}`;
}

/**
 * The sides of an older cycle in batting order, from its first ball: the match itself has other
 * sides by now. Balls stored before they carried their sides fall back to the match's.
 */
const teamsOfCycle = (match, first) =>
  first?.battingTeam ? [first.battingTeam, first.bowlingTeam] : match.teams;

/** Final score of each innings, top scorer and top wicket-taker of one cycle, from its balls. */
async function cycleStats(matchId, cycle) {
  const key = { matchId, cycle };
  const [innings, batters, bowlers, last, first] = await Promise.all([
    Ball.aggregate([
      { $match: key },
      { $sort: { seq: 1 } },
      { $group: { _id: '$innings', score: { $last: '$scoreAfter' } } },
      { $sort: { _id: 1 } },
    ]),
    Ball.aggregate([
      { $match: { ...key, batter: { $ne: null } } },
      {
        $group: {
          _id: '$batter',
          runs: { $sum: { $ifNull: ['$batterRuns', 0] } },
          balls: { $sum: { $cond: [{ $eq: ['$extra', 'wide'] }, 0, 1] } },
        },
      },
      { $sort: { runs: -1, balls: 1, _id: 1 } },
      { $limit: 1 },
    ]),
    Ball.aggregate([
      { $match: { ...key, bowler: { $ne: null } } },
      {
        $group: {
          _id: '$bowler',
          // Run-outs are not the bowler's.
          wickets: {
            $sum: { $cond: [{ $and: ['$wicket', { $ne: ['$dismissal', 'runout'] }] }, 1, 0] },
          },
          runsConceded: {
            $sum: { $cond: [{ $in: ['$extra', ['bye', 'legbye']] }, 0, '$runs'] },
          },
        },
      },
      { $sort: { wickets: -1, runsConceded: 1, _id: 1 } },
      { $limit: 1 },
    ]),
    Ball.findOne(key).sort({ seq: -1 }).select('createdAt').lean(),
    Ball.findOne({ ...key, innings: 1 })
      .sort({ seq: 1 })
      .select('battingTeam bowlingTeam')
      .lean(),
  ]);
  const top = batters[0];
  const best = bowlers[0];
  return {
    innings: innings.map((i) => ({
      innings: i._id,
      runs: i.score?.runs ?? 0,
      wickets: i.score?.wickets ?? 0,
      overs: i.score?.overs ?? '0.0',
    })),
    topScorer: top ? { name: top._id, runs: top.runs, balls: top.balls } : null,
    topWicketTaker:
      best && best.wickets > 0
        ? { name: best._id, wickets: best.wickets, runsConceded: best.runsConceded }
        : null,
    lastBallAt: last?.createdAt ?? null,
    firstBall: first,
  };
}

/** How many documents of each kind the cycle holds (what the cleanup will remove). */
export async function cycleCounts(matchId, cycle) {
  const key = { matchId, cycle };
  const [balls, predictions, chats, summaries] = await Promise.all([
    Ball.countDocuments(key),
    Prediction.countDocuments(key),
    Chat.countDocuments(key),
    Summary.countDocuments(key),
  ]);
  return { balls, predictions, chats, summaries };
}

/**
 * Builds the archive document of one cycle without storing it. `hints` ({ status, result,
 * endedAt, teams }) come from the moment the match ended, in case the match has moved on since.
 * Throws ArchiveError for the live cycle: only finished cycles are archived.
 */
export async function buildArchive(matchId, cycle, { hints = {}, now = new Date() } = {}) {
  const match = await Match.findById(matchId).lean();
  if (!match) throw new ArchiveError(`Match ${matchId} not found`);
  const sameCycle = match.cycle === cycle;
  if (sameCycle && match.status !== 'completed') {
    throw new ArchiveError(`Cycle ${cycle} of ${matchId} is still live`);
  }
  if (cycle > match.cycle) throw new ArchiveError(`Cycle ${cycle} of ${matchId} has not started`);

  const [stats, summaries, board, counts] = await Promise.all([
    cycleStats(matchId, cycle),
    Summary.find({ matchId, cycle }).sort({ innings: 1 }).lean(),
    leaderboard(matchId, cycle, ARCHIVE_LEADERBOARD),
    cycleCounts(matchId, cycle),
  ]);

  const teams = hints.teams ?? (sameCycle ? match.teams : teamsOfCycle(match, stats.firstBall));
  const innings = stats.innings.map((i) => ({ ...i, battingTeam: teams[i.innings - 1] }));
  const result =
    hints.result ?? (sameCycle ? match.result : resultFromScores(teams, innings, match.maxOvers));
  const status = hints.status ?? (sameCycle || result ? 'completed' : 'abandoned');
  const endedAt =
    hints.endedAt ?? (sameCycle ? match.completedAt : null) ?? stats.lastBallAt ?? now;

  return {
    matchId,
    cycle,
    title: teams.every((t) => match.teams.includes(t)) ? match.title : teams.join(' vs '),
    teams,
    status,
    result: result ?? null,
    endedAt,
    innings,
    topScorer: stats.topScorer,
    topWicketTaker: stats.topWicketTaker,
    summaries: summaries.map((s) => ({
      innings: s.innings,
      battingTeam: s.battingTeam,
      highlights: s.highlights,
      source: s.source,
    })),
    leaderboard: board.map((r) => ({
      rank: r.rank,
      userId: r.userId,
      name: r.name,
      points: r.points,
      exact: r.exact,
      predictions: r.predictions,
    })),
    counts,
  };
}

/**
 * Archives one finished cycle. Idempotent: an existing archive is returned as it is (another
 * instance may have written it first). Once the archive is stored, the cycle's balls and
 * predictions get finishedAt, which starts their TTL backstop. Returns { archive, created }.
 */
export async function archiveCycle(matchId, cycle, { hints, now = new Date() } = {}) {
  const key = { matchId, cycle };
  let archive = await MatchArchive.findOne(key).lean();
  let created = false;
  if (!archive) {
    const doc = await buildArchive(matchId, cycle, { hints, now });
    try {
      archive = (await MatchArchive.create(doc)).toObject();
      created = true;
    } catch (err) {
      if (err.code !== 11000) throw err;
      archive = await MatchArchive.findOne(key).lean();
    }
  }
  // Also on an existing archive, in case a crash came between the two writes. Idempotent.
  const unmarked = { ...key, finishedAt: { $exists: false } };
  await Promise.all([
    Ball.updateMany(unmarked, { $set: { finishedAt: now } }),
    Prediction.updateMany(unmarked, { $set: { finishedAt: now } }),
  ]);
  if (created) {
    getHub().publish(
      matchId,
      JSON.stringify({ type: 'archive', archive: archiveJson(archive), serverTs: Date.now() }),
    );
  }
  return { archive, created };
}

/** Finished matches of a match id, newest first. */
export async function listArchives(matchId, limit = 10) {
  const docs = await MatchArchive.find({ matchId }).sort({ cycle: -1 }).limit(limit).lean();
  return docs.map(archiveJson);
}

// ---- Archiving when a match ends -------------------------------------------------------

const pending = new Set();
let onArchived = null;

/** Called with { matchId, cycle, archive } after each end-of-match archive (index.js: cleanup). */
export const setArchivedListener = (fn) => {
  onArchived = fn;
};

/**
 * Archives a cycle that just ended, in the background: after `after` (the last innings summary,
 * so the archive includes it), never delaying the live feed. The cleanup sweep archives any
 * cycle this misses (crash, restart), so a failure here only logs.
 */
export function scheduleArchive({ matchId, cycle, hints, after = Promise.resolve() }) {
  const job = Promise.resolve(after)
    .catch(() => {})
    .then(() => archiveCycle(matchId, cycle, { hints }))
    .then(({ archive }) => onArchived?.({ matchId, cycle, archive }))
    .catch((err) => console.error(`[archive] ${matchId} cycle ${cycle} failed: ${err.message}`))
    .finally(() => pending.delete(job));
  pending.add(job);
  return job;
}

export const archivesIdle = () => Promise.all([...pending]);
