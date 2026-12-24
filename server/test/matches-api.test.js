import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { ensureMatch, DEMO_MATCH } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { ballsSince, parseSince } from '../src/lib/balls.js';

const app = createApp();
const get = (url) => request(app).get(url);

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe('GET /api/matches', () => {
  it('includes the demo match even when the database is empty', async () => {
    const res = await get('/api/matches');

    expect(res.status).toBe(200);
    expect(res.body.matches).toHaveLength(1);
    expect(res.body.matches[0]).toEqual({
      id: 'demo',
      title: DEMO_MATCH.title,
      teams: DEMO_MATCH.teams,
      kits: expect.any(Object),
      tossOpen: false,
      status: 'live',
      cycle: 1,
      result: null,
      lastSeq: 0,
      score: {
        innings: 1,
        battingTeam: DEMO_MATCH.teams[0],
        runs: 0,
        wickets: 0,
        overs: '0.0',
        target: null,
      },
      innings: [{ battingTeam: DEMO_MATCH.teams[0], runs: 0, wickets: 0, overs: '0.0' }],
    });
  });

  it('shows the current score, and lists demo first', async () => {
    await ensureMatch({ id: 'other', title: 'Other', teams: ['X', 'Y'] });
    await ensureMatch(DEMO_MATCH);
    await ingestBall('demo', { runs: 4 });
    await ingestBall('demo', { extra: 'wide' });
    await ingestBall('demo', { wicket: true });
    await ingestBall('other', { runs: 1 }); // "other" is now the most recently updated

    const { body } = await get('/api/matches').expect(200);
    expect(body.matches.map((m) => m.id)).toEqual(['demo', 'other']);
    expect(body.matches[0]).toMatchObject({
      lastSeq: 3,
      score: { runs: 5, wickets: 1, overs: '0.2' },
    });
  });

  it('shows the chase with its target in innings 2', async () => {
    await ensureMatch({ ...DEMO_MATCH, maxOvers: 1 });
    for (let i = 0; i < 6; i++) await ingestBall('demo', { runs: 1 });
    await ingestBall('demo', { runs: 2 });

    const { body } = await get('/api/matches');
    expect(body.matches[0].score).toEqual({
      innings: 2,
      battingTeam: DEMO_MATCH.teams[1],
      runs: 2,
      wickets: 0,
      overs: '0.1',
      target: 7,
    });
  });
});

describe('GET /api/matches/:id/balls', () => {
  beforeEach(async () => {
    await ensureMatch({ id: 'm', title: 'M', teams: ['A', 'B'] });
    await ensureMatch({ id: 'n', title: 'N', teams: ['C', 'D'] });
    for (let i = 0; i < 5; i++) await ingestBall('m', { runs: i });
    await ingestBall('n', { runs: 6 }); // another match's balls must not leak in
  });

  const seqs = (res) => res.body.balls.map((b) => b.seq);

  it('since=0 returns every ball, ascending, in the stored shape', async () => {
    const res = await get('/api/matches/m/balls?since=0');

    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['balls']);
    expect(seqs(res)).toEqual([1, 2, 3, 4, 5]);
    expect(res.body.balls[2]).toMatchObject({
      matchId: 'm',
      seq: 3,
      cycle: 1,
      innings: 1,
      label: '0.3',
      runs: 2,
      scoreAfter: { runs: 3, wickets: 0, overs: '0.3' },
    });
    expect(res.body.balls[0]).not.toHaveProperty('_id');
    expect(res.body.balls[0]).not.toHaveProperty('__v');
  });

  it('since in the middle returns only later balls', async () => {
    expect(seqs(await get('/api/matches/m/balls?since=3'))).toEqual([4, 5]);
  });

  it('since equal to the latest seq returns an empty array', async () => {
    const res = await get('/api/matches/m/balls?since=5');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ balls: [] });
  });

  it('since beyond the latest seq returns an empty array', async () => {
    const res = await get('/api/matches/m/balls?since=999');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ balls: [] });
  });

  it('missing since returns every ball', async () => {
    expect(seqs(await get('/api/matches/m/balls'))).toEqual([1, 2, 3, 4, 5]);
  });

  it.each(['abc', '-1', '2.5', '', '1e3', '0x10', ' 2'])(
    'invalid since=%j is treated as 0',
    async (since) => {
      const res = await get(`/api/matches/m/balls?since=${encodeURIComponent(since)}`);
      expect(res.status).toBe(200);
      expect(seqs(res)).toEqual([1, 2, 3, 4, 5]);
    },
  );

  it('repeated since params are treated as 0', async () => {
    expect(seqs(await get('/api/matches/m/balls?since=2&since=4'))).toEqual([1, 2, 3, 4, 5]);
  });

  it('404 for an unknown match', async () => {
    const res = await get('/api/matches/nope/balls?since=0');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('a known match with no balls returns an empty array', async () => {
    await ensureMatch({ id: 'empty', title: 'E', teams: ['A', 'B'] });
    await get('/api/matches/empty/balls').expect(200, { balls: [] });
  });
});

describe('parseSince', () => {
  it.each([
    ['0', 0],
    ['42', 42],
    [undefined, 0],
    [['1', '2'], 0],
    ['-3', 0],
    ['7.0', 0],
  ])('%j -> %i', (raw, expected) => {
    expect(parseSince(raw)).toBe(expected);
  });
});

/** Every stage name in a query plan, depth first. */
function stages(plan) {
  if (!plan) return [];
  const children = [plan.inputStage, ...(plan.inputStages ?? [])].filter(Boolean);
  return [plan, ...children.flatMap(stages)];
}

describe('balls query plan', () => {
  it('uses the { matchId, seq } index with no collection scan and no in-memory sort', async () => {
    await ensureMatch({ id: 'm', title: 'M', teams: ['A', 'B'] });
    await ensureMatch({ id: 'n', title: 'N', teams: ['C', 'D'] });
    for (let i = 0; i < 20; i++) await ingestBall(i % 2 ? 'm' : 'n', { runs: 1 });

    const explain = await ballsSince('m', 4).explain('executionStats');
    const plan = stages(explain.queryPlanner.winningPlan);
    const names = plan.map((s) => s.stage);

    expect(names).toContain('IXSCAN');
    expect(names).not.toContain('COLLSCAN');
    expect(names).not.toContain('SORT');
    expect(plan.find((s) => s.stage === 'IXSCAN')).toMatchObject({
      indexName: 'matchId_1_seq_1',
      keyPattern: { matchId: 1, seq: 1 },
    });

    // Only the matching balls are read: m has seqs 5..10 above since=4.
    const stats = explain.executionStats;
    expect(stats.nReturned).toBe(6);
    expect(stats.totalDocsExamined).toBe(6);
    expect(stats.totalKeysExamined).toBeLessThanOrEqual(7);
  });
});
