import { describe, it, expect } from 'vitest';
import {
  ballChip,
  charCount,
  nextOverToPredict,
  overInProgress,
  pointsFor,
  currentScore,
  describeBall,
  legalBallsFrom,
  runRate,
  scoreAnnouncement,
  thisOver,
} from './score.js';
import { delivery, summary } from '../test/cricket.js';

describe('legalBallsFrom / runRate', () => {
  it('converts overs strings to legal balls', () => {
    expect(legalBallsFrom('0.0')).toBe(0);
    expect(legalBallsFrom('5.4')).toBe(34);
    expect(legalBallsFrom('12')).toBe(72);
  });

  it('gives runs per over to 2 decimals, 0 before any legal ball', () => {
    expect(runRate(0, 0)).toBe(0);
    expect(runRate(10, 6)).toBe(10);
    expect(runRate(7, 4)).toBe(10.5);
    expect(runRate(1, 3)).toBe(2);
    expect(runRate(5, 7)).toBe(4.29);
  });
});

describe('currentScore', () => {
  it('uses the match summary before the first ball', () => {
    const score = currentScore(summary(), []);
    expect(score).toMatchObject({
      innings: 1,
      battingTeam: 'Harbour Hawks',
      runs: 0,
      wickets: 0,
      overs: '0.0',
      runRate: 0,
      target: null,
      striker: null,
      bowler: null,
    });
  });

  it("is driven by the latest ball's scoreAfter, with its striker and bowler", () => {
    const balls = [
      delivery(1, { after: { runs: 4, wickets: 0, overs: '0.1' } }),
      delivery(2, {
        wicket: true,
        batter: 'C. Opener',
        bowler: 'D. Quick',
        after: { runs: 4, wickets: 1, overs: '0.2' },
      }),
    ];
    // The summary is older than the balls: the ball wins.
    const score = currentScore(summary(), balls);
    expect(score).toMatchObject({ runs: 4, wickets: 1, overs: '0.2', runRate: 12 });
    expect(score.striker).toBe('C. Opener');
    expect(score.bowler).toBe('D. Quick');
  });

  it('falls back to the summary when the latest ball belongs to a finished innings', () => {
    const match = summary({ currentInnings: 1 });
    match.innings[1].state = { runs: 0, wickets: 0, legalBalls: 0, target: 25 };
    const score = currentScore(match, [delivery(12, { over: 1, ball: 6 })]);
    expect(score).toMatchObject({
      innings: 2,
      battingTeam: 'Desert Falcons',
      runs: 0,
      target: 25,
      need: 25,
      ballsLeft: 12,
      striker: null,
    });
  });

  it('works out the chase from scoreAfter', () => {
    const match = summary({ currentInnings: 1 });
    match.innings[1].state = { runs: 0, wickets: 0, legalBalls: 0, target: 25 };
    const ball = delivery(15, { innings: 2, after: { runs: 10, wickets: 2, overs: '0.3' } });
    expect(currentScore(match, [ball])).toMatchObject({ runs: 10, need: 15, ballsLeft: 9 });
  });

  it('ignores a ball from an older cycle', () => {
    const match = summary({ cycle: 2 });
    expect(currentScore(match, [delivery(5)]).runs).toBe(0);
  });
});

describe('thisOver', () => {
  it('lists the balls of the over in progress, including extras', () => {
    const balls = [
      delivery(5, { over: 0, ball: 5 }),
      delivery(6, { over: 0, ball: 6 }),
      delivery(7, { over: 1, ball: 1 }),
      delivery(8, { over: 1, ball: 1, extra: 'wide' }),
      delivery(9, { over: 1, ball: 2 }),
    ];
    expect(thisOver(summary(), balls).map((b) => b.seq)).toEqual([7, 8, 9]);
  });

  it('is empty before the first ball of the innings', () => {
    expect(thisOver(summary(), [])).toEqual([]);
  });
});

describe('ballChip', () => {
  const chip = (extra) => ballChip(delivery(1, extra));

  it('shows wides as Wd', () => {
    expect(chip({ extra: 'wide', runs: 1 })).toEqual({ text: 'Wd', kind: 'extra', label: 'Wide' });
    expect(chip({ extra: 'wide', runs: 5 }).text).toBe('5Wd');
  });

  it('labels the other outcomes', () => {
    expect(chip({ wicket: true, runs: 0 }).text).toBe('W');
    expect(chip({ extra: 'noball', runs: 1 }).text).toBe('Nb');
    expect(chip({ extra: 'bye', runs: 2 }).text).toBe('2b');
    expect(chip({ extra: 'legbye', runs: 1 })).toMatchObject({ text: '1lb', label: '1 leg bye' });
    expect(chip({ runs: 0 })).toMatchObject({ text: '•', kind: 'dot', label: 'Dot ball' });
    expect(chip({ runs: 4 }).kind).toBe('four');
    expect(chip({ runs: 6 }).kind).toBe('six');
    expect(chip({ runs: 2 })).toMatchObject({ text: '2', label: '2 runs' });
  });
});

describe('describeBall / scoreAnnouncement', () => {
  it('describes a ball until commentary arrives', () => {
    expect(describeBall(delivery(1, { runs: 4 }))).toBe('B. Bowler to A. Striker, four.');
  });

  it('announces the score, and the chase when there is one', () => {
    const score = currentScore(summary(), [
      delivery(3, { after: { runs: 9, wickets: 1, overs: '0.3' } }),
    ]);
    expect(scoreAnnouncement(score)).toBe('Harbour Hawks 9 for 1 after 0.3 overs.');
    expect(scoreAnnouncement({ ...score, target: 20, need: 11, ballsLeft: 9 })).toBe(
      'Harbour Hawks 9 for 1 after 0.3 overs. Need 11 from 9 balls.',
    );
    expect(scoreAnnouncement(null)).toBe('');
  });
});

describe('predictions helpers', () => {
  it('scores 10 / 3 / 0 like the server', () => {
    expect(pointsFor('6-10', '6-10')).toBe(10);
    expect(pointsFor('0-5', '6-10')).toBe(3);
    expect(pointsFor('11+', '6-10')).toBe(3);
    expect(pointsFor('0-5', '11+')).toBe(0);
  });

  it('offers the first over before any ball, then the over after the latest ball', () => {
    expect(nextOverToPredict(summary(), [])).toEqual({ cycle: 1, innings: 1, over: 0 });
    expect(nextOverToPredict(summary(), [delivery(2, { over: 0, ball: 2 })])).toMatchObject({
      over: 1,
    });
    expect(overInProgress(summary(), [delivery(2, { over: 0, ball: 2 })])).toEqual({
      cycle: 1,
      innings: 1,
      over: 0,
    });
    expect(overInProgress(summary(), [])).toBeNull();
  });

  it('has nothing to offer in the last over or once the match is over', () => {
    expect(nextOverToPredict(summary(), [delivery(8, { over: 1, ball: 2 })])).toBeNull(); // maxOvers 2
    expect(nextOverToPredict(summary({ status: 'completed' }), [])).toBeNull();
  });

  it('starts the chase at over 0 of innings 2', () => {
    const match = summary({ currentInnings: 1 });
    expect(nextOverToPredict(match, [delivery(12, { over: 1, ball: 6 })])).toEqual({
      cycle: 1,
      innings: 2,
      over: 0,
    });
  });

  it('counts code points', () => {
    expect(charCount('Six! 🏏')).toBe(6);
  });
});
