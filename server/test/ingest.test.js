import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { ingestBall } from '../src/lib/ingest.js';
import { ensureMatch, startNewCycle } from '../src/lib/matches.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { getHub } from '../src/realtime/hub.js';
import { createLocalHub } from '../src/realtime/hub.js';

const M = 'm1';
const teams = ['Alpha', 'Beta'];
const newMatch = (maxOvers = 20) => ensureMatch({ id: M, title: 'Alpha vs Beta', teams, maxOvers });

async function ingestMany(n, outcome) {
  const results = [];
  for (let i = 0; i < n; i++) results.push(await ingestBall(M, outcome));
  return results;
}

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe('ingestBall', () => {
  it('stores the ball with seq 1 and updates the match state', async () => {
    await newMatch();
    const { ball, match } = await ingestBall(M, { runs: 4 });

    expect(ball).toMatchObject({
      matchId: M,
      seq: 1,
      cycle: 1,
      innings: 1,
      label: '0.1',
      runs: 4,
      scoreAfter: { runs: 4, wickets: 0, overs: '0.1' },
    });
    expect(match.lastSeq).toBe(1);
    expect(match.innings[0].state.runs).toBe(4);
    expect(await Ball.countDocuments({ matchId: M })).toBe(1);
  });

  it('rejects an unknown match and an invalid outcome without using a seq', async () => {
    await expect(ingestBall('nope', { runs: 1 })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await newMatch();
    await expect(ingestBall(M, { extra: 'wide', wicket: true })).rejects.toThrow(/wide/);
    expect((await Match.findById(M)).lastSeq).toBe(0);
  });

  it('allocates unique, gap-free seqs under concurrent ingests', async () => {
    await newMatch();
    const results = await Promise.all(Array.from({ length: 10 }, () => ingestBall(M, { runs: 1 })));
    const seqs = results.map((r) => r.ball.seq).sort((a, b) => a - b);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const match = await Match.findById(M);
    expect(match.lastSeq).toBe(10);
    expect(match.innings[0].state.runs).toBe(10); // no lost updates
  });

  it('publishes each ball to the hub as a JSON string', async () => {
    await newMatch();
    const messages = [];
    const unsubscribe = getHub().subscribe(M, (json) => messages.push(json));
    await ingestBall(M, { runs: 6 });
    unsubscribe();
    await ingestBall(M, { runs: 1 });

    expect(messages).toHaveLength(1);
    expect(typeof messages[0]).toBe('string');
    const msg = JSON.parse(messages[0]);
    expect(msg).toMatchObject({ type: 'ball', ball: { seq: 1, runs: 6 }, match: { id: M } });
  });
});

describe('innings and match end', () => {
  it('innings 1 ends at 10 wickets and the chase starts with target = runs + 1', async () => {
    await newMatch();
    await ingestBall(M, { runs: 4 });
    await ingestMany(10, { wicket: true });

    const match = await Match.findById(M);
    expect(match.innings[0].state).toMatchObject({ wickets: 10, endReason: 'all_out' });
    expect(match.currentInnings).toBe(1);
    expect(match.innings[1]).toMatchObject({ battingTeam: 'Beta', bowlingTeam: 'Alpha' });
    expect(match.innings[1].state).toMatchObject({ target: 5, runs: 0, legalBalls: 0 });

    const next = await ingestBall(M, { runs: 1 });
    expect(next.ball).toMatchObject({ innings: 2, seq: 12, label: '0.1' });
  });

  it('innings 1 ends after max overs', async () => {
    await newMatch(2);
    await ingestMany(11, { runs: 1 });
    expect((await Match.findById(M)).currentInnings).toBe(0);
    await ingestBall(M, { runs: 1 });
    const match = await Match.findById(M);
    expect(match.innings[0].state).toMatchObject({ endReason: 'overs_complete', runs: 12 });
    expect(match.currentInnings).toBe(1);
  });

  it('the chasing side wins as soon as it passes the target', async () => {
    await newMatch(1);
    await ingestMany(6, { runs: 1 }); // 6 runs, target 7
    await ingestBall(M, { runs: 6 });
    const { match } = await ingestBall(M, { runs: 1 });
    expect(match.status).toBe('completed');
    expect(match.result).toBe('Beta won by 10 wickets');
    expect(match.completedAt).toBeInstanceOf(Date);
    await expect(ingestBall(M, { runs: 1 })).rejects.toMatchObject({ code: 'NOT_LIVE' });
  });

  it('the side batting first wins by runs, and equal scores are a tie', async () => {
    await newMatch(1);
    await ingestMany(6, { runs: 2 }); // 12
    await ingestMany(6, { runs: 1 }); // 6
    expect((await Match.findById(M)).result).toBe('Alpha won by 6 runs');

    await startNewCycle(M);
    await ingestMany(6, { runs: 1 }); // 6
    await ingestMany(6, { runs: 1 }); // 6
    expect((await Match.findById(M)).result).toBe('Match tied');
  });
});

describe('cycles', () => {
  it('a new cycle restarts the match but seq keeps counting', async () => {
    await newMatch(1);
    await ingestMany(12, { runs: 0 });
    expect((await Match.findById(M)).status).toBe('completed');

    const match = await startNewCycle(M);
    expect(match).toMatchObject({ status: 'live', cycle: 2, currentInnings: 0, lastSeq: 12 });
    expect(match.innings).toHaveLength(1);

    const { ball } = await ingestBall(M, { runs: 1 });
    expect(ball).toMatchObject({ seq: 13, cycle: 2, innings: 1, label: '0.1' });
  });

  it('ensureMatch never overwrites an existing match', async () => {
    await newMatch();
    await ingestBall(M, { runs: 1 });
    await ensureMatch({ id: M, title: 'Other', teams: ['X', 'Y'] });
    const match = await Match.findById(M);
    expect(match).toMatchObject({ title: 'Alpha vs Beta', lastSeq: 1 });
  });
});

describe('local hub', () => {
  it('delivers only to subscribers of the same match', () => {
    const hub = createLocalHub();
    const a = [];
    const b = [];
    hub.subscribe('a', (m) => a.push(m));
    hub.subscribe('b', (m) => b.push(m));
    hub.publish('a', '{"x":1}');
    expect(a).toEqual(['{"x":1}']);
    expect(b).toEqual([]);
  });
});
