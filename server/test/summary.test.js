import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { ensureMatch } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { buildInningsFacts } from '../src/lib/inningsFacts.js';
import {
  parseHighlights,
  rejectReason,
  summarizeInnings,
  templateHighlights,
  SUMMARY_SYSTEM_PROMPT,
} from '../src/ai/summary.js';
import { numbersGrounded } from '../src/ai/ask.js';
import { createInningsSummary, summariesIdle } from '../src/lib/summaries.js';
import { getHub, setHub, createLocalHub } from '../src/realtime/hub.js';
import { setLlm, createFakeLlm } from '../src/ai/llm.js';
import { Summary } from '../src/models/Summary.js';

const M = 's';
const squads = {
  A: Array.from({ length: 11 }, (_, i) => `a${i + 1}`),
  B: Array.from({ length: 11 }, (_, i) => `b${i + 1}`),
};
const quiet = { warn: () => {} };

/** A 1-over first innings: 4, W, 6, wide, 1, 0, 2 -> 14/1 in 1.0 overs. */
const OVER = [
  { runs: 4 },
  { runs: 0, wicket: true },
  { runs: 6 },
  { runs: 0, extra: 'wide' }, // 1-run wide (the penalty)
  { runs: 1 },
  { runs: 0 },
  { runs: 2 },
];

async function playFirstInnings() {
  for (const o of OVER) await ingestBall(M, o);
  await summariesIdle();
}

const llmSaying = (text) => ({ complete: vi.fn(async () => text) });

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  setLlm(createFakeLlm()); // no LLM: summaries use the template
  await ensureMatch({ id: M, title: 'S', teams: ['A', 'B'], maxOvers: 1, squads });
});

describe('buildInningsFacts', () => {
  it('collects total, top scorer, best bowler, boundaries, fall of wickets and best over', async () => {
    await playFirstInnings();
    const f = await buildInningsFacts(M, 1, 1);
    expect(f).toMatchObject({
      innings: 1,
      battingTeam: 'A',
      bowlingTeam: 'B',
      total: { runs: 14, wickets: 1, overs: '1.0', runRate: 14, extras: 1 },
      boundaries: { fours: 1, sixes: 1, total: 2 },
      bestOver: { over: 1, runs: 14, wickets: 1 },
    });
    expect(f.topScorer).toMatchObject({ runs: 7, balls: 2, sixes: 1 }); // the six, then a single
    expect(f.bestBowler).toMatchObject({ wickets: 1, runsConceded: 14, overs: '1.0' });
    expect(f.fallOfWickets).toEqual([
      { wicket: 1, score: 4, overs: '0.2', batter: expect.any(String) },
    ]);
  });

  it('is null for an innings without balls', async () => {
    expect(await buildInningsFacts(M, 1, 1)).toBeNull();
  });
});

describe('highlight validation', () => {
  let facts;
  beforeEach(async () => {
    await playFirstInnings();
    facts = await buildInningsFacts(M, 1, 1);
  });

  it('parses one highlight per line, without bullets or numbering', () => {
    expect(parseHighlights('1. One.\n\n- Two.\n• Three.\n')).toEqual(['One.', 'Two.', 'Three.']);
    expect(parseHighlights(null)).toEqual([]);
  });

  it('accepts exactly 3 short highlights whose numbers are all in the facts', () => {
    expect(rejectReason(['A made 14/1.', 'A six.', 'Over 1 went for 14.'], facts)).toBeNull();
  });

  it.each([
    [['Only one.'], /expected 3 highlights, got 1/],
    [['1.', '2.', '3.', '4.'], /expected 3 highlights, got 4/],
    [['A made 14/1.', 'A scored 15 runs.', 'Nice.'], /number not in facts/],
    [['ok', 'ok', 'x'.repeat(161)], /too long/],
    [['CANNOT_ANSWER', 'a', 'b'], /could not answer/],
  ])('rejects %j', (highlights, reason) => {
    expect(rejectReason(highlights, facts)).toMatch(reason);
  });

  it('uses the LLM highlights when they pass, sending only the facts', async () => {
    const llm = llmSaying(
      'A made 14/1 in one over.\nThere were 2 boundaries.\nOver 1 went for 14.',
    );
    const r = await summarizeInnings({ facts, llm });
    expect(r).toEqual({
      highlights: ['A made 14/1 in one over.', 'There were 2 boundaries.', 'Over 1 went for 14.'],
      source: 'llm',
    });
    const call = llm.complete.mock.calls[0][0];
    expect(call.system).toBe(SUMMARY_SYSTEM_PROMPT);
    expect(call.system).toMatch(/exactly 3 highlights/);
    expect(JSON.parse(call.prompt)).toEqual({ facts });
  });

  it.each([
    ['an invented number', 'A made 14/1.\nThey hit 9 sixes.\nGreat.'],
    ['two highlights', 'A made 14/1.\nGreat.'],
    ['an empty reply', ''],
  ])('falls back to the template for %s', async (_, text) => {
    const r = await summarizeInnings({ facts, llm: llmSaying(text) });
    expect(r.source).toBe('template');
    expect(r.highlights).toEqual(templateHighlights(facts));
  });

  it('falls back to the template when the LLM fails or is too slow', async () => {
    const failing = { complete: async () => Promise.reject(new Error('503')) };
    expect((await summarizeInnings({ facts, llm: failing })).source).toBe('template');

    const slow = { complete: () => new Promise((r) => setTimeout(() => r('a\nb\nc'), 500)) };
    const r = await summarizeInnings({ facts, llm: slow, timeoutMs: 50 });
    expect(r).toMatchObject({ source: 'template', reason: 'timed out after 50 ms' });
  });

  it('template: exactly 3 highlights, every number from the facts', () => {
    const lines = templateHighlights(facts);
    expect(lines).toHaveLength(3);
    for (const line of lines) expect(numbersGrounded(line, facts)).toBe(true);
    expect(lines[0]).toBe('A made 14/1 in 1.0 overs at 14 an over.');
    expect(lines[2]).toMatch(/best bowler with 1 for 14 in 1.0 overs/);
  });

  it('template: no wicket -> best over; no runs off the bat -> boundaries', () => {
    const lines = templateHighlights({
      ...facts,
      topScorer: { ...facts.topScorer, runs: 0 },
      bestBowler: null,
    });
    expect(lines[1]).toBe('The innings had 1 four and 1 six.');
    expect(lines[2]).toMatch(/^The best over was over 1, which went for 14 runs off /);
    for (const line of lines) expect(numbersGrounded(line, facts)).toBe(true);
  });
});

describe('innings summaries end to end', () => {
  it('stores one summary when the innings ends, broadcasts it and serves it', async () => {
    const published = [];
    const hub = createLocalHub();
    const previous = getHub();
    setHub(hub);
    hub.subscribe(M, (json) => published.push(JSON.parse(json)));
    try {
      setLlm(llmSaying('A made 14/1.\nA hit 2 boundaries.\nOver 1 cost 14 runs.'));
      await playFirstInnings();
    } finally {
      setHub(previous);
    }

    const sent = published.filter((m) => m.type === 'innings_summary');
    expect(sent).toHaveLength(1);
    expect(sent[0].summary).toMatchObject({
      matchId: M,
      cycle: 1,
      innings: 1,
      battingTeam: 'A',
      runs: 14,
      wickets: 1,
      overs: '1.0',
      source: 'llm',
      highlights: ['A made 14/1.', 'A hit 2 boundaries.', 'Over 1 cost 14 runs.'],
    });
    // After the innings' last ball, not before it.
    const lastBall = published.findLastIndex((m) => m.type === 'ball');
    expect(published.indexOf(sent[0])).toBeGreaterThan(lastBall);

    const res = await request(createApp()).get(`/api/matches/${M}/summaries`).expect(200);
    expect(res.body.summaries).toEqual([JSON.parse(JSON.stringify(sent[0].summary))]);
  });

  it('is idempotent: a second run returns the stored summary and publishes nothing', async () => {
    await playFirstInnings();
    const first = await Summary.findOne({ matchId: M }).lean();
    const published = [];
    const off = getHub().subscribe(M, (j) => published.push(j));
    const again = await createInningsSummary({ matchId: M, cycle: 1, innings: 1, log: quiet });
    off();
    expect(again.id).toBe(first._id.toString());
    expect(published).toEqual([]);
    expect(await Summary.countDocuments()).toBe(1);
  });

  it('uses the template when there is no LLM', async () => {
    await playFirstInnings();
    const s = await Summary.findOne({ matchId: M }).lean();
    expect(s.source).toBe('template');
    expect(s.highlights).toHaveLength(3);
  });

  it('GET /summaries: 404 for an unknown match, [] before any innings ends', async () => {
    await request(createApp()).get('/api/matches/nope/summaries').expect(404);
    const res = await request(createApp()).get(`/api/matches/${M}/summaries`).expect(200);
    expect(res.body).toEqual({ summaries: [] });
  });
});
