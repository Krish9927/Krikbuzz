import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { ensureMatch } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { ballEvents } from '../src/lib/events.js';

const ball = (o) => ({ extra: null, batterRuns: 0, wicket: false, isLegal: true, ...o });
const batting = (runs) => ({ batters: { x: { runs } }, bowlers: {} });

describe('ballEvents', () => {
  it('tells fours and sixes off the bat, including off a no-ball, but not byes', () => {
    expect(ballEvents(ball({ batterRuns: 4 }))).toEqual(['four']);
    expect(ballEvents(ball({ batterRuns: 6 }))).toEqual(['six']);
    expect(ballEvents(ball({ batterRuns: 4, extra: 'noball', isLegal: false }))).toEqual(['four']);
    expect(ballEvents(ball({ batterRuns: 0, extra: 'bye' }))).toEqual([]);
    expect(ballEvents(ball({ wicket: true }))).toEqual(['wicket']);
  });

  it('marks the ball that takes a batter past 50 and past 100, once', () => {
    const at = (was, now, b = ball({ batterRuns: now - was })) =>
      ballEvents(b, { before: batting(was), after: batting(now), batter: 'x' });
    expect(at(46, 50)).toEqual(['fifty', 'four']);
    expect(at(50, 51)).toEqual([]);
    expect(at(96, 102)).toEqual(['hundred', 'six']);
    expect(at(0, 1)).toEqual([]);
  });
});

describe('events on ingested balls', () => {
  const squads = {
    A: Array.from({ length: 11 }, (_, i) => `a${i + 1}`),
    B: Array.from({ length: 11 }, (_, i) => `b${i + 1}`),
  };
  beforeAll(startDb);
  afterAll(stopDb);
  beforeEach(clearDb);

  it('a hat-trick: three wickets in a row by one bowler, a wide in between does not break it', async () => {
    await ensureMatch({ id: 'h', title: 'H', teams: ['A', 'B'], maxOvers: 5, squads });
    const play = async (o) => (await ingestBall('h', o)).ball;
    expect((await play({ wicket: true })).events).toEqual(['wicket']);
    expect((await play({ wicket: true })).events).toEqual(['wicket']);
    await play({ runs: 0, extra: 'wide' });
    const third = await play({ wicket: true });
    expect(third.events).toEqual(['wicket', 'hattrick']);
    expect(third.bowler).toBe('b7');
    // A dot ball ends the streak: the next wicket is just a wicket.
    await play({ runs: 0 });
    expect((await play({ wicket: true })).events).toEqual(['wicket']);
  });

  it('a fifty, with the batter score on the ball', async () => {
    await ensureMatch({ id: 'f', title: 'F', teams: ['A', 'B'], maxOvers: 5, squads });
    const play = async (o) => (await ingestBall('f', o)).ball;
    for (let i = 0; i < 6; i++) await play({ runs: 6 }); // a1: 36, then ends change
    await play({ runs: 1 }); // a2 takes a single, a1 back on strike
    await play({ runs: 6 }); // 42
    await play({ runs: 6 }); // 48
    const fifty = await play({ runs: 6 }); // 54
    expect(fifty).toMatchObject({ batter: 'a1', events: ['fifty', 'six'] });
    expect(fifty.batterScore).toEqual({ runs: 54, balls: 9 });
  });

  it('still tells wickets, fours and sixes for a match without squads', async () => {
    await ensureMatch({ id: 'n', title: 'N', teams: ['A', 'B'] });
    expect((await ingestBall('n', { runs: 6 })).ball).toMatchObject({
      events: ['six'],
      batterScore: null,
    });
  });
});
