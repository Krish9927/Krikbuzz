import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { ensureMatch } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { leaderboard } from '../src/lib/predictions.js';
import { awardCycle, awardComment } from '../src/lib/awards.js';
import { badgeOf } from '../src/lib/badges.js';
import { marketResults, overStats, scorePicks } from '../src/lib/markets.js';
import { Prediction } from '../src/models/Prediction.js';
import { Award } from '../src/models/Award.js';
import { User } from '../src/models/User.js';
import { signToken } from '../src/lib/auth.js';
import { getHub } from '../src/realtime/hub.js';

const app = createApp();
const M = 'mk';

async function makeUser(name) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@x.com`, passwordHash: 'x' });
  return { user, token: signToken(user) };
}
const predict = (token, body) =>
  request(app)
    .post(`/api/matches/${M}/predictions`)
    .set('Authorization', `Bearer ${token}`)
    .send(body);
const play = async (outcomes) => {
  for (const o of outcomes) await ingestBall(M, o);
};

/** Over 1 of the tests: a six, a four, a single, a two, a wide, a wicket, then two dots. */
const OVER = [
  { runs: 6 },
  { runs: 4 },
  { runs: 1 },
  { runs: 2 },
  { runs: 0, extra: 'wide' },
  { wicket: true },
  { runs: 0 },
];

describe('markets (pure)', () => {
  it('counts what happened in an over and picks each market winner', () => {
    const balls = [
      { runs: 6, batterRuns: 6, extra: null, wicket: false },
      { runs: 4, batterRuns: 4, extra: null, wicket: false },
      { runs: 1, batterRuns: 1, extra: null, wicket: false },
      { runs: 2, batterRuns: 2, extra: null, wicket: false },
      { runs: 1, batterRuns: 0, extra: 'wide', wicket: false },
      { runs: 5, batterRuns: 4, extra: 'noball', wicket: false },
      { runs: 0, batterRuns: 0, extra: null, wicket: true },
    ];
    const stats = overStats(balls);
    expect(stats).toEqual({
      runs: 19,
      wickets: 1,
      sixes: 1,
      fours: 2,
      singles: 1,
      doubles: 1,
      extras: 2,
    });
    expect(marketResults(stats)).toEqual({
      wicket: 'yes',
      sixes: '1',
      fours: '2+',
      singles: '0-1',
      doubles: '1',
      extras: '2+',
    });
  });

  it('pays rarer calls more and nothing for a wrong one', () => {
    const results = { wicket: 'yes', sixes: '0', fours: '1' };
    expect(scorePicks({ wicket: 'yes', sixes: '2+', fours: '1' }, results)).toEqual({
      wicket: 5,
      sixes: 0,
      fours: 4,
    });
    expect(scorePicks({ wicket: 'no' }, { wicket: 'no' })).toEqual({ wicket: 2 });
  });
});

describe('badges (pure)', () => {
  it('shows the badge won most often, the higher one on a tie, with counts', () => {
    expect(badgeOf(null)).toBeNull();
    expect(badgeOf({ master: 0, pro: 0, specialist: 0 })).toBeNull();
    expect(badgeOf({ master: 1, pro: 3, specialist: 2 })).toMatchObject({
      type: 'pro',
      label: 'Pro',
      count: 3,
      total: 6,
    });
    expect(badgeOf({ master: 2, pro: 2, specialist: 0 }).type).toBe('master');
  });

  it('writes a comment for each place', () => {
    expect(awardComment('master', { points: 40, correct: 6, specialty: 'sixes' })).toBe(
      'Prediction Master: read the match like a captain, 40 pts and 6 correct calls, deadliest on sixes.',
    );
    expect(awardComment('pro', { points: 20, correct: 1, specialty: null })).toBe(
      'Pro call-maker: 20 pts from 1 correct call.',
    );
    expect(awardComment('specialist', { points: 9, correct: 2, specialty: 'wicket' })).toBe(
      'Wicket specialist: 9 pts with 2 correct calls.',
    );
  });
});

describe('with the database', () => {
  let a;
  let b;
  beforeAll(startDb);
  afterAll(stopDb);
  beforeEach(async () => {
    await clearDb();
    await ensureMatch({ id: M, title: 'MK', teams: ['A', 'B'], maxOvers: 1 });
    a = await makeUser('Asha');
    b = await makeUser('Bilal');
  });

  it('takes market picks one at a time, but each only once, and validates them', async () => {
    expect((await predict(a.token, { innings: 1, over: 0, picks: { wicket: 'yes' } })).status).toBe(
      201,
    );
    const second = await predict(a.token, {
      innings: 1,
      over: 0,
      bucket: '11+',
      picks: { sixes: '1' },
    });
    expect(second.status).toBe(201);
    expect(second.body.prediction).toMatchObject({
      bucket: '11+',
      picks: { wicket: 'yes', sixes: '1' },
    });
    const again = await predict(a.token, { innings: 1, over: 0, picks: { wicket: 'no' } });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'DUPLICATE' });
    expect(await Prediction.countDocuments()).toBe(1);

    expect((await predict(a.token, { innings: 1, over: 0 })).status).toBe(400);
    expect((await predict(a.token, { innings: 1, over: 0, picks: { sixes: '7' } })).status).toBe(
      400,
    );
    expect((await predict(a.token, { innings: 1, over: 0, picks: { tosses: 'yes' } })).status).toBe(
      400,
    );
  });

  it('scores every pick when the over ends, with a breakdown and right calls', async () => {
    await predict(a.token, {
      innings: 1,
      over: 0,
      bucket: '11+', // 14 runs: exact
      picks: { wicket: 'yes', sixes: '1', fours: '0', singles: '0-1', doubles: '1', extras: '1' },
    });
    await predict(b.token, { innings: 1, over: 0, picks: { wicket: 'no' } });
    const events = [];
    const off = getHub().subscribe(M, (json) => {
      const msg = JSON.parse(json);
      if (msg.type === 'leaderboard') events.push(msg);
    });
    await play(OVER);
    off();

    const pa = await Prediction.findOne({ userId: a.user._id }).lean();
    expect(pa.breakdown).toEqual({
      runs: 10,
      wicket: 5,
      sixes: 6,
      fours: 0,
      singles: 4,
      doubles: 4,
      extras: 5,
    });
    expect(pa).toMatchObject({ points: 34, correct: 6 });
    const pb = await Prediction.findOne({ userId: b.user._id }).lean();
    expect(pb).toMatchObject({ points: 0, correct: 0 });

    expect(events.at(-1).over.results).toMatchObject({ wicket: 'yes', sixes: '1', fours: '1' });
    const board = await leaderboard(M, 1);
    expect(board[0]).toMatchObject({ name: 'Asha', points: 34, exact: 6, badge: null });
  });

  it('crowns the top three when the match ends, once, and shows their badge on their name', async () => {
    const c = await makeUser('Chen');
    const d = await makeUser('Dev');
    await predict(a.token, { innings: 1, over: 0, bucket: '11+', picks: { sixes: '1' } }); // 16
    await predict(b.token, { innings: 1, over: 0, picks: { wicket: 'yes', fours: '1' } }); // 9
    await predict(c.token, { innings: 1, over: 0, picks: { extras: '1' } }); // 5
    await predict(d.token, { innings: 1, over: 0, picks: { wicket: 'no' } }); // 0: never placed
    await play(OVER); // innings 1 ends (1 over)
    await predict(a.token, { innings: 2, over: 0, picks: { wicket: 'no' } });
    await play([{ runs: 0 }, { runs: 0 }, { runs: 0 }, { runs: 0 }, { runs: 0 }, { runs: 0 }]);

    // The match is over: awardCycle runs in the background from ingest. Await it again: it
    // must not award twice.
    await vi_waitForAwards();
    const awards = await awardCycle(M, 1);
    expect(awards.map((x) => [x.rank, x.name, x.badge, x.points])).toEqual([
      [1, 'Asha', 'master', 18],
      [2, 'Bilal', 'pro', 9],
      [3, 'Chen', 'specialist', 5],
    ]);
    expect(awards[0].comment).toBe(
      'Prediction Master: read the match like a captain, 18 pts and 3 correct calls, deadliest on runs.',
    );
    expect(awards[2].comment).toBe('Extras specialist: 5 pts with 1 correct call.');
    expect(await Award.countDocuments()).toBe(3);
    expect((await User.findById(a.user._id).lean()).badges).toMatchObject({ master: 1, pro: 0 });
    expect((await User.findById(d.user._id).lean()).badges).toMatchObject({ master: 0, pro: 0 });

    const res = await request(app).get(`/api/matches/${M}/awards`);
    expect(res.status).toBe(200);
    expect(res.body.cycle).toBe(1);
    expect(res.body.awards[0]).toMatchObject({
      name: 'Asha',
      emoji: '👑',
      badgeLabel: 'Master',
      holds: { type: 'master', count: 1 },
    });
    const board = await leaderboard(M, 1);
    expect(board[0].badge).toMatchObject({ type: 'master', label: 'Master', count: 1 });

    const me = await request(app).get('/api/me').set('Authorization', `Bearer ${a.token}`);
    expect(me.body.user.badge).toMatchObject({ type: 'master', count: 1 });
  });

  it('GET /awards is empty before any match finished', async () => {
    const res = await request(app).get(`/api/matches/${M}/awards`);
    expect(res.body).toEqual({ cycle: null, awards: [] });
  });
});

/** Waits until the background awardCycle from ingest has stored its awards. */
async function vi_waitForAwards() {
  for (let i = 0; i < 50; i++) {
    if ((await Award.countDocuments()) >= 3) return;
    await new Promise((r) => setTimeout(r, 20));
  }
}
