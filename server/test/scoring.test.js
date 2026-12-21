import { describe, it, expect } from 'vitest';
import {
  createInnings,
  applyBall,
  isOverComplete,
  oversString,
  runRate,
  bucketFor,
  scorePrediction,
} from '../src/lib/scoring.js';

/** Apply a list of outcomes; returns the final state and every ball. */
function play(outcomes, state = createInnings()) {
  const balls = [];
  for (const o of outcomes) {
    const r = applyBall(state, o);
    state = r.state;
    balls.push(r.ball);
  }
  return { state, balls };
}

const dot = { runs: 0 };
const repeat = (n, o) => Array.from({ length: n }, () => o);

describe('applyBall: basics', () => {
  it('adds runs off the bat as a legal ball', () => {
    const { state, ball } = applyBall(createInnings(), { runs: 4 });
    expect(state).toMatchObject({ runs: 4, wickets: 0, legalBalls: 1, overRuns: 4 });
    expect(ball).toMatchObject({
      over: 0,
      ballInOver: 1,
      label: '0.1',
      isLegal: true,
      extra: null,
      runs: 4,
      batterRuns: 4,
      extrasRuns: 0,
      wicket: false,
      scoreAfter: { runs: 4, wickets: 0, overs: '0.1' },
    });
  });

  it('does not mutate the input state', () => {
    const s = createInnings();
    const copy = structuredClone(s);
    applyBall(s, { runs: 6 });
    expect(s).toEqual(copy);
  });

  it('defaults an empty outcome to a dot ball', () => {
    const { state, ball } = applyBall(createInnings(), {});
    expect(state.legalBalls).toBe(1);
    expect(ball.runs).toBe(0);
  });

  it.each([[-1], [8], [1.5], ['4']])('rejects invalid runs %p', (runs) => {
    expect(() => applyBall(createInnings(), { runs })).toThrow(/Invalid runs/);
  });

  it('rejects an unknown extra type', () => {
    expect(() => applyBall(createInnings(), { extra: 'overthrow' })).toThrow(/Invalid extra/);
  });
});

describe('applyBall: extras', () => {
  it('a wide is 1 penalty run, not a legal ball, and stays in the same over', () => {
    const { state, ball } = applyBall(createInnings(), { extra: 'wide' });
    expect(state).toMatchObject({ runs: 1, legalBalls: 0, over: 0, overLegalBalls: 0 });
    expect(ball).toMatchObject({
      isLegal: false,
      runs: 1,
      extrasRuns: 1,
      batterRuns: 0,
      label: '0.0',
    });
    expect(ball.scoreAfter.overs).toBe('0.0');
  });

  it('wide then 6 legal balls completes the over with 7 deliveries', () => {
    const { state, balls } = play([{ extra: 'wide' }, ...repeat(6, { runs: 1 })]);
    expect(balls).toHaveLength(7);
    expect(balls.every((b) => b.over === 0)).toBe(true);
    expect(balls.map((b) => b.ballInOver)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(state.legalBalls).toBe(6);
    expect(isOverComplete(state)).toBe(true);
    expect(state.overRuns).toBe(7);
    expect(balls.at(-1).scoreAfter).toEqual({ runs: 7, wickets: 0, overs: '1.0' });
  });

  it('wide runs (e.g. 4 wides) all count as extras', () => {
    const { ball } = applyBall(createInnings(), { extra: 'wide', runs: 4 });
    expect(ball).toMatchObject({ runs: 5, extrasRuns: 5, batterRuns: 0 });
  });

  it('a no-ball is 1 penalty plus runs off the bat, and not a legal ball', () => {
    const { state, ball } = applyBall(createInnings(), { extra: 'noball', runs: 4 });
    expect(state).toMatchObject({ runs: 5, legalBalls: 0, overLegalBalls: 0 });
    expect(ball).toMatchObject({ isLegal: false, runs: 5, batterRuns: 4, extrasRuns: 1 });
  });

  it('a no-ball needs one extra legal ball to finish the over', () => {
    const five = play([...repeat(5, dot), { extra: 'noball' }]);
    expect(isOverComplete(five.state)).toBe(false);
    const six = applyBall(five.state, dot);
    expect(isOverComplete(six.state)).toBe(true);
    expect(six.ball).toMatchObject({ over: 0, ballInOver: 6 });
  });

  it('byes and leg-byes are legal balls whose runs are extras', () => {
    const { state, balls } = play([
      { extra: 'bye', runs: 2 },
      { extra: 'legbye', runs: 1 },
    ]);
    expect(state).toMatchObject({ runs: 3, legalBalls: 2 });
    expect(balls[0]).toMatchObject({ isLegal: true, runs: 2, extrasRuns: 2, batterRuns: 0 });
    expect(balls[1]).toMatchObject({ isLegal: true, runs: 1, extrasRuns: 1, batterRuns: 0 });
  });
});

describe('applyBall: wickets', () => {
  it('never allows a wicket on a wide', () => {
    expect(() => applyBall(createInnings(), { extra: 'wide', wicket: true })).toThrow(/wide/);
  });

  it('never allows a wicket on a no-ball', () => {
    expect(() => applyBall(createInnings(), { extra: 'noball', wicket: true })).toThrow(/noball/);
  });

  it('a wicket on the 6th ball counts and completes the over', () => {
    const { state, balls } = play([...repeat(5, { runs: 1 }), { wicket: true }]);
    expect(state).toMatchObject({ runs: 5, wickets: 1, legalBalls: 6 });
    expect(isOverComplete(state)).toBe(true);
    expect(balls.at(-1)).toMatchObject({
      over: 0,
      ballInOver: 6,
      wicket: true,
      scoreAfter: { runs: 5, wickets: 1, overs: '1.0' },
    });
  });

  it('a wicket can fall on a bye (e.g. run out) with the runs still counted', () => {
    const { state } = applyBall(createInnings(), { extra: 'bye', runs: 1, wicket: true });
    expect(state).toMatchObject({ runs: 1, wickets: 1, legalBalls: 1 });
  });
});

describe('overs', () => {
  it('the delivery after a complete over starts the next over and resets over runs', () => {
    const first = play(repeat(6, { runs: 2 }));
    expect(first.state.overRuns).toBe(12);
    const { state, ball } = applyBall(first.state, { extra: 'wide' });
    expect(ball).toMatchObject({ over: 1, ballInOver: 0, label: '1.0' });
    expect(state).toMatchObject({ over: 1, overLegalBalls: 0, overRuns: 1 });
    expect(isOverComplete(state)).toBe(false);
  });

  it('over runs include wides, no-balls, byes and leg-byes', () => {
    const { state } = play([
      { runs: 1 },
      { extra: 'wide' }, // 1
      { extra: 'noball', runs: 2 }, // 3
      { extra: 'bye', runs: 1 },
      { extra: 'legbye', runs: 2 },
      { runs: 4 },
      dot,
      { runs: 6 },
    ]);
    expect(isOverComplete(state)).toBe(true);
    expect(state.overRuns).toBe(1 + 1 + 3 + 1 + 2 + 4 + 0 + 6);
    expect(state.runs).toBe(state.overRuns);
  });

  it('isOverComplete is false at the start of an innings', () => {
    expect(isOverComplete(createInnings())).toBe(false);
  });
});

describe('innings end', () => {
  it('ends all out at 10 wickets', () => {
    const { state } = play(repeat(10, { wicket: true }));
    expect(state).toMatchObject({ complete: true, endReason: 'all_out', wickets: 10 });
  });

  it('ends when the overs are used up', () => {
    const { state } = play(repeat(12, dot), createInnings({ maxOvers: 2 }));
    expect(state).toMatchObject({ complete: true, endReason: 'overs_complete' });
  });

  it('does not end on a wide after the last legal ball is due', () => {
    const { state } = play([...repeat(5, dot), { extra: 'wide' }], createInnings({ maxOvers: 1 }));
    expect(state.complete).toBe(false);
  });

  it('ends as soon as the target is reached, even on an extra', () => {
    const start = createInnings({ target: 5 });
    const { state } = play([{ runs: 4 }, { extra: 'wide' }], start);
    expect(state).toMatchObject({ complete: true, endReason: 'target_reached', runs: 5 });
  });

  it('target reached on the last ball wins over overs complete', () => {
    const { state } = play(
      [...repeat(5, dot), { runs: 6 }],
      createInnings({ maxOvers: 1, target: 6 }),
    );
    expect(state.endReason).toBe('target_reached');
  });

  it('a custom wicket limit is respected', () => {
    const { state } = play(repeat(2, { wicket: true }), createInnings({ maxWickets: 2 }));
    expect(state.endReason).toBe('all_out');
  });

  it('rejects any ball after the innings is complete', () => {
    const { state } = play(repeat(6, dot), createInnings({ maxOvers: 1 }));
    expect(() => applyBall(state, dot)).toThrow(/complete/);
  });
});

describe('oversString', () => {
  it.each([
    [0, '0.0'],
    [5, '0.5'],
    [6, '1.0'],
    [15, '2.3'],
    [120, '20.0'],
  ])('%i legal balls -> %s', (balls, expected) => {
    expect(oversString(balls)).toBe(expected);
  });
});

describe('runRate', () => {
  it('is 0 at 0 balls (no division by zero)', () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(5, 0)).toBe(0); // e.g. only wides bowled so far
  });

  it('is runs per over', () => {
    expect(runRate(12, 6)).toBe(12);
    expect(runRate(45, 30)).toBe(9);
  });

  it('rounds to 2 decimals', () => {
    expect(runRate(10, 7)).toBe(8.57);
    expect(runRate(1, 3)).toBe(2);
  });
});

describe('bucketFor', () => {
  it.each([
    [0, '0-5'],
    [5, '0-5'],
    [6, '6-10'],
    [10, '6-10'],
    [11, '11+'],
    [36, '11+'],
  ])('%i runs -> %s', (runs, bucket) => {
    expect(bucketFor(runs)).toBe(bucket);
  });

  it.each([[-1], [2.5], [null]])('rejects %p', (runs) => {
    expect(() => bucketFor(runs)).toThrow();
  });
});

describe('scorePrediction', () => {
  it.each([
    ['0-5', '0-5', 10],
    ['6-10', '6-10', 10],
    ['11+', '11+', 10],
    ['0-5', '6-10', 5],
    ['6-10', '0-5', 5],
    ['6-10', '11+', 5],
    ['11+', '6-10', 5],
    ['0-5', '11+', 0],
    ['11+', '0-5', 0],
  ])('predicted %s, actual %s -> %i points', (pred, actual, points) => {
    expect(scorePrediction(pred, actual)).toBe(points);
  });

  it('works with bucketFor on the 5/6 and 10/11 edges', () => {
    expect(scorePrediction('0-5', bucketFor(6))).toBe(5);
    expect(scorePrediction('6-10', bucketFor(11))).toBe(5);
  });

  it('rejects an unknown bucket', () => {
    expect(() => scorePrediction('7-9', '0-5')).toThrow(/bucket/);
  });
});
