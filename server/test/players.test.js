import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { initialLineup, nextLineup, bowlerFor } from '../src/lib/players.js';
import { applyBall, createInnings } from '../src/lib/scoring.js';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { ensureMatch } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { Match } from '../src/models/Match.js';

const ballOf = (outcome) => applyBall(createInnings(), outcome).ball;
const step = (lineup, outcome, overComplete = false) =>
  nextLineup(lineup, ballOf(outcome), { overComplete });

describe('nextLineup', () => {
  const start = initialLineup(); // striker 0, non-striker 1, next 2

  it.each([
    [{ runs: 0 }, { striker: 0, nonStriker: 1 }],
    [{ runs: 1 }, { striker: 1, nonStriker: 0 }],
    [{ runs: 2 }, { striker: 0, nonStriker: 1 }],
    [{ runs: 3 }, { striker: 1, nonStriker: 0 }],
    [{ runs: 4 }, { striker: 0, nonStriker: 1 }],
    [{ extra: 'wide' }, { striker: 0, nonStriker: 1 }], // the 1 is a penalty, not run
    [
      { extra: 'wide', runs: 1 },
      { striker: 1, nonStriker: 0 },
    ], // ran one on a wide
    [
      { extra: 'noball', runs: 1 },
      { striker: 1, nonStriker: 0 },
    ],
    [
      { extra: 'bye', runs: 1 },
      { striker: 1, nonStriker: 0 },
    ],
    [
      { extra: 'legbye', runs: 2 },
      { striker: 0, nonStriker: 1 },
    ],
  ])('%j changes ends correctly', (outcome, expected) => {
    expect(step(start, outcome)).toEqual({ ...expected, next: 2 });
  });

  it('brings the next batter in for the dismissed striker', () => {
    expect(step(start, { wicket: true })).toEqual({ striker: 2, nonStriker: 1, next: 3 });
  });

  it('replaces the dismissed batter at the non-striker end after crossing (run out on a bye)', () => {
    expect(step(start, { extra: 'bye', runs: 1, wicket: true })).toEqual({
      striker: 1,
      nonStriker: 2,
      next: 3,
    });
  });

  it('changes ends at the end of the over', () => {
    expect(step(start, { runs: 0 }, true)).toEqual({ striker: 1, nonStriker: 0, next: 2 });
    expect(step(start, { runs: 1 }, true)).toEqual({ striker: 0, nonStriker: 1, next: 2 });
  });
});

describe('bowlerFor', () => {
  const squad = Array.from({ length: 11 }, (_, i) => `p${i + 1}`);

  it('uses the last five players in turn and never the same bowler twice in a row', () => {
    const bowlers = Array.from({ length: 20 }, (_, over) => bowlerFor(squad, over));
    expect(new Set(bowlers)).toEqual(new Set(['p7', 'p8', 'p9', 'p10', 'p11']));
    for (let i = 1; i < bowlers.length; i++) expect(bowlers[i]).not.toBe(bowlers[i - 1]);
  });
});

describe('ingest with squads', () => {
  const squads = {
    A: Array.from({ length: 11 }, (_, i) => `a${i + 1}`),
    B: Array.from({ length: 11 }, (_, i) => `b${i + 1}`),
  };

  beforeAll(startDb);
  afterAll(stopDb);
  beforeEach(clearDb);

  it('stamps batter and bowler on every ball and keeps the lineup', async () => {
    await ensureMatch({ id: 'p', title: 'P', teams: ['A', 'B'], maxOvers: 2, squads });
    const outcomes = [
      { runs: 1 },
      { runs: 0 },
      { wicket: true },
      { runs: 0 },
      { runs: 0 },
      { runs: 0 },
    ];
    const balls = [];
    for (const o of outcomes) balls.push((await ingestBall('p', o)).ball);
    const next = (await ingestBall('p', { runs: 0 })).ball; // first ball of over 2

    expect(balls.map((b) => b.batter)).toEqual(['a1', 'a2', 'a2', 'a3', 'a3', 'a3']);
    expect(balls.every((b) => b.bowler === 'b7')).toBe(true);
    // End of over: ends change, so a1 faces the new bowler.
    expect(next).toMatchObject({ batter: 'a1', bowler: 'b8' });
    // a1 (index 0) on strike, a3 (index 2) at the other end, a4 (index 3) in next; b8 is
    // bowling over 2 (index 1).
    expect((await Match.findById('p')).innings[0].lineup).toEqual({
      striker: 0,
      nonStriker: 2,
      next: 3,
      bowler: 'b8',
      bowlerOver: 1,
    });
  });

  it('switches to the other squad in the second innings', async () => {
    await ensureMatch({ id: 'p', title: 'P', teams: ['A', 'B'], maxOvers: 1, squads });
    for (let i = 0; i < 6; i++) await ingestBall('p', { runs: 0 });
    const { ball } = await ingestBall('p', { runs: 1 });
    expect(ball).toMatchObject({ innings: 2, batter: 'b1', bowler: 'a7' });
  });

  it('leaves batter and bowler null for a match without squads', async () => {
    await ensureMatch({ id: 'n', title: 'N', teams: ['A', 'B'] });
    const { ball } = await ingestBall('n', { runs: 4 });
    expect(ball).toMatchObject({ batter: null, bowler: null });
  });

  it('adds squads to a match stored before squads existed, without touching its score', async () => {
    await ensureMatch({ id: 'old', title: 'Old', teams: ['A', 'B'] });
    await ingestBall('old', { runs: 6 });
    const match = await ensureMatch({ id: 'old', title: 'Old', teams: ['A', 'B'], squads });
    expect(match.squads).toEqual(squads);
    expect(match.innings[0].state.runs).toBe(6);
    expect((await ingestBall('old', { runs: 1 })).ball.batter).toBe('a1');
  });
});
