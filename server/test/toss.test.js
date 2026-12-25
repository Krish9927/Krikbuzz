import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { ensureMatch, pickKits, DEMO_MATCH } from '../src/lib/matches.js';
import { flipToss, scoreToss, TOSS_POINTS } from '../src/lib/toss.js';
import { archiveCycle } from '../src/lib/archive.js';
import { leaderboard } from '../src/lib/predictions.js';
import { getHub } from '../src/realtime/hub.js';
import { summariesIdle } from '../src/lib/summaries.js';
import { Match } from '../src/models/Match.js';
import { Summary } from '../src/models/Summary.js';
import { drawFixture } from '../src/sim/franchises.js';
import { createSimulator, disposeAllSimulators } from '../src/sim/simulator.js';

const app = createApp();
const M = 'demo';
const [HAWKS, FALCONS] = DEMO_MATCH.teams;
const TOSS_MS = 15_000;

let tokens;
let events;
let unsubscribe;
const pick = (team, token = tokens[0]) =>
  request(app)
    .post(`/api/matches/${M}/toss`)
    .set('Authorization', `Bearer ${token}`)
    .send({ team });
const stored = () => Match.findById(M).lean();
const closeToss = () =>
  Match.updateOne({ _id: M }, { 'toss.closesAt': new Date(Date.now() - 1000) });
/** random() results in order: index of the winner in teams, then 0 = bat, 1 = field. */
const coin = (...results) => ({ random: () => results.shift() });

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  await ensureMatch(DEMO_MATCH);
  tokens = [];
  for (const name of ['Asha', 'Ravi']) {
    const res = await request(app)
      .post('/api/auth/signup')
      .send({ name, email: `${name}@example.com`, password: 'password123' });
    tokens.push(res.body.token);
  }
  events = [];
  unsubscribe = getHub().subscribe(M, (json) => events.push(JSON.parse(json)));
});
afterEach(async () => {
  unsubscribe();
  await disposeAllSimulators();
});

describe('the toss', () => {
  it('opens before the first ball, waits, then decides who bats', async () => {
    const sim = createSimulator({ matchId: M, tossMs: TOSS_MS });
    expect((await sim.step()).type).toBe('cycle');
    const open = events.at(-1).match.toss;
    expect(open.status).toBe('open');
    expect(open.remainingMs).toBeGreaterThan(TOSS_MS - 2000);
    expect(open).not.toHaveProperty('winner'); // nothing to peek at

    expect(await sim.step()).toMatchObject({ type: 'toss-open' });
    await closeToss();
    expect((await sim.step()).type).toBe('toss');
    const match = await stored();
    const { winner, decision } = match.toss;
    const first = decision === 'bat' ? winner : match.teams.find((t) => t !== winner);
    expect(match.teams[0]).toBe(first);
    expect(match.innings[0].battingTeam).toBe(first);
    const event = events.find((e) => e.type === 'toss');
    expect(event.scenes).toEqual([{ type: 'toss', ms: 5000, kit: match.kits[winner] }]);

    const { ball } = await sim.step();
    expect(DEMO_MATCH.squads[first]).toContain(ball.batter);
    expect(events.at(-1).scenes[0].kit).toBe(match.kits[first]);
  });

  it('starts every new match with a toss, and none without TOSS_MS', async () => {
    const sim = createSimulator({ matchId: M, tossMs: TOSS_MS });
    await sim.reset();
    expect(await stored()).toMatchObject({ cycle: 2, toss: { status: 'open' } });
    await createSimulator({ matchId: M }).reset();
    expect(await stored()).toMatchObject({ cycle: 3, toss: null });
  });

  it('lets a fan switch the call until it closes, then scores it once', async () => {
    await createSimulator({ matchId: M, tossMs: TOSS_MS }).step();
    await pick(HAWKS).expect(200);
    const switched = await pick(FALCONS).expect(200);
    expect(switched.body.prediction).toMatchObject({ toss: FALCONS, points: null });
    await pick(HAWKS, tokens[1]).expect(200);
    await pick('Nobody XI').expect(400);
    await request(app).post(`/api/matches/${M}/toss`).send({ team: HAWKS }).expect(401);

    await closeToss();
    expect((await pick(HAWKS).expect(409)).body.error.code).toBe('LOCKED');
    const match = await stored();
    await flipToss(match, coin(match.teams.indexOf(FALCONS), 1));
    expect((await stored()).teams).toEqual([HAWKS, FALCONS]); // Falcons chose to field

    const board = await leaderboard(M, 1);
    expect(board.map((r) => [r.name, r.points, r.exact])).toEqual([
      ['Asha', TOSS_POINTS, 1],
      ['Ravi', 0, 0],
    ]);
    expect(events.at(-1)).toMatchObject({ type: 'board', leaderboard: board });
    expect(await scoreToss({ matchId: M, cycle: 1, winner: FALCONS })).toBe(0);
    expect(await flipToss(match, coin(0, 0))).toBeNull(); // only one toss per match
  });

  it('archives an old match with its own batting order', async () => {
    const sim = createSimulator({ matchId: M, tossMs: TOSS_MS });
    await sim.step();
    const match = await stored();
    await flipToss(match, coin(match.teams.indexOf(FALCONS), 0));
    await sim.step();
    await sim.reset();
    const next = await stored();
    await flipToss(next, coin(next.teams.indexOf(HAWKS), 0));
    const { archive } = await archiveCycle(M, 1);
    expect(archive.teams).toEqual([FALCONS, HAWKS]);
    expect(archive.innings[0].battingTeam).toBe(FALCONS);
  });

  it('draws two sides for every match, and archives the ones that played', async () => {
    const sim = createSimulator({ matchId: M, tossMs: TOSS_MS, draw: drawFixture });
    await sim.step();
    const first = await stored();
    expect(first.teams).not.toContain(HAWKS); // drawn before the very first toss too
    expect(first.innings[0].battingTeam).toBe(first.teams[0]);
    await flipToss(first, coin(1, 0));
    const { ball } = await sim.step();
    expect(first.squads[ball.battingTeam]).toContain(ball.batter);

    await sim.reset();
    const next = await stored();
    expect([...next.teams].sort()).not.toEqual([...first.teams].sort());
    expect(Object.keys(next.squads).sort()).toEqual([...next.teams].sort());
    const { archive } = await archiveCycle(M, 1);
    expect(archive.teams).toEqual([first.teams[1], first.teams[0]]);
    expect([...archive.title.split(' vs ')].sort()).toEqual([...first.teams].sort());
  });

  it('gives each side its own colour, either way round', () => {
    expect(pickKits(['A', 'B'], () => 0.1)).toEqual({ A: 'red', B: 'yellow' });
    expect(pickKits(['A', 'B'], () => 0.9)).toEqual({ A: 'yellow', B: 'red' });
  });

  it('is called during the second innings when play never stops', async () => {
    const sim = createSimulator({
      matchId: M,
      tossMs: TOSS_MS,
      ballGapMs: 1000,
      draw: drawFixture,
    });
    let r = await sim.step(); // no waiting: the coin goes up and the first ball is bowled
    expect(r.type).toBe('ball');
    expect((await stored()).toss.status).toBe('done');
    await pick((await stored()).teams[0]).expect(409); // too late for this match's

    while (!(await stored()).next) r = await sim.step();
    expect((await stored()).currentInnings).toBe(1);
    const { next, teams: played } = await stored();
    await sim.step();
    expect(events.findLast((e) => e.type === 'ball').match.next).toEqual({
      cycle: 2,
      title: next.title,
      teams: next.teams,
      kits: next.kits,
    });
    await pick('Nobody XI').expect(400);
    await pick(next.teams[0]).expect(200);
    await pick(next.teams[1], tokens[1]).expect(200);

    while (r.status !== 'completed') r = await sim.step();
    expect((await sim.step()).type).toBe('cycle');
    const match = await stored();
    expect(match).toMatchObject({ cycle: 2, next: null, title: next.title, kits: next.kits });
    expect([...match.teams].sort()).toEqual([...next.teams].sort());
    const right = match.toss.winner === next.teams[0] ? 'Asha' : 'Ravi';
    const board = await leaderboard(M, 2);
    expect(board[0]).toMatchObject({ name: right, points: TOSS_POINTS });
    expect(board[1].points).toBe(0);
    await pick(match.teams[0]).expect(409);

    // The last match's summary has its own teams and result, though the next one is on.
    await summariesIdle();
    const last = await Summary.findOne({ matchId: M, cycle: 1, innings: 2 }).lean();
    expect([last.facts.bowlingTeam, last.facts.battingTeam]).toEqual(played);
    expect(last.facts.result).toMatch(/won by|tied/);
  }, 60_000);
});
