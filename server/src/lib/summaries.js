import { Summary } from '../models/Summary.js';
import { getHub } from '../realtime/hub.js';
import { buildInningsFacts } from './inningsFacts.js';
import { summarizeInnings } from '../ai/summary.js';

export function summaryJson(s) {
  return {
    id: s._id.toString(),
    matchId: s.matchId,
    cycle: s.cycle,
    innings: s.innings,
    battingTeam: s.battingTeam,
    runs: s.runs,
    wickets: s.wickets,
    overs: s.overs,
    highlights: s.highlights,
    source: s.source,
    createdAt: s.createdAt,
  };
}

/**
 * Builds, stores and broadcasts the summary of one finished innings. Idempotent: if it exists
 * (or another instance stores it first) nothing is published again. Returns the summary JSON,
 * or null when the innings has no balls.
 */
export async function createInningsSummary({
  matchId,
  cycle,
  innings,
  match,
  timeoutMs,
  llm,
  log = console,
}) {
  const key = { matchId, cycle, innings };
  const existing = await Summary.findOne(key).lean();
  if (existing) return summaryJson(existing);

  const facts = await buildInningsFacts(matchId, cycle, innings, match);
  if (!facts) return null;
  const { highlights, source, reason } = await summarizeInnings({ facts, timeoutMs, llm });
  if (reason) log.warn(`[summary] ${matchId} innings ${innings}: template used (${reason})`);

  let doc;
  try {
    doc = await Summary.create({
      ...key,
      battingTeam: facts.battingTeam,
      runs: facts.total.runs,
      wickets: facts.total.wickets,
      overs: facts.total.overs,
      highlights,
      source,
      facts,
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    return summaryJson(await Summary.findOne(key).lean()); // someone else was first
  }
  const summary = summaryJson(doc);
  getHub().publish(
    matchId,
    JSON.stringify({ type: 'innings_summary', matchId, summary, serverTs: Date.now() }),
  );
  return summary;
}

// Summaries run in the background (the LLM may take seconds); tests wait with summariesIdle().
const pending = new Set();
let summaryTimeoutMs = 8000;
export const setSummaryTimeout = (ms) => {
  summaryTimeoutMs = ms;
};

/** Starts the summary of a finished innings without waiting for it. */
export function scheduleInningsSummary(key) {
  const job = createInningsSummary({ ...key, timeoutMs: summaryTimeoutMs })
    .catch((err) => console.error(`[summary] ${key.matchId} innings ${key.innings} failed:`, err))
    .finally(() => pending.delete(job));
  pending.add(job);
  return job;
}

export const summariesIdle = () => Promise.all([...pending]);

/** Summaries of the match's given cycle, innings 1 first. */
export async function listSummaries(matchId, cycle) {
  const docs = await Summary.find({ matchId, cycle }).sort({ innings: 1 }).lean();
  return docs.map(summaryJson);
}
