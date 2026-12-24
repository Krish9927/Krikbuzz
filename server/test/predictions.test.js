import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { ensureMatch, startNewCycle } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { scoreOver, leaderboard } from '../src/lib/predictions.js';
import { Prediction } from '../src/models/Prediction.js';
import { User } from '../src/models/User.js';
import { signToken } from '../src/lib/auth.js';
import { getHub } from '../src/realtime/hub.js';

const app = createApp();
const M = 'm';

async function makeUser(name) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@x.com`, passwordHash: 'x' });
  return { user, token: signToken(user) };
}

const predict = (token, body, matchId = M) => {
  const req = request(app).post(`/api/matches/${matchId}/predictions`).send(body);
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

const ingestAll = async (outcomes) => {
  for (const o of outcomes) await ingestBall(M, o);
};
const dots = (n) => Array.from({ length: n }, () => ({ runs: 0 }));

/** Collects leaderboard events published on the hub. */
function watchLeaderboard() {
  const events = [];
  const off = getHub().subscribe(M, (json) => {
    const msg = JSON.parse(json);
    if (msg.type === 'leaderboard') events.push(msg);
  });
  return { events, off };
}

let fan;

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  await ensureMatch({ id: M, title: 'M', teams: ['A', 'B'], maxOvers: 5 });
  fan = await makeUser('Fan');
});

describe('POST /api/matches/:id/predictions', () => {
  it('201: stores a prediction for the current cycle', async () => {
    const res = await predict(fan.token, { innings: 1, over: 0, bucket: '6-10' });

    expect(res.status).toBe(201);
    expect(res.body.prediction).toMatchObject({
      id: expect.any(String),
      matchId: M,
      cycle: 1,
      innings: 1,
      over: 0,
      bucket: '6-10',
      points: null,
      scoredAt: null,
    });
  });

  it('401 without a token', async () => {
    await predict(null, { innings: 1, over: 0, bucket: '0-5' }).expect(401);
  });

  it('404 for an unknown match', async () => {
    await predict(fan.token, { innings: 1, over: 0, bucket: '0-5' }, 'nope').expect(404);
  });

  it.each([
    ['bad bucket', { innings: 1, over: 0, bucket: '5-9' }],
    ['innings 3', { innings: 3, over: 0, bucket: '0-5' }],
    ['negative over', { innings: 1, over: -1, bucket: '0-5' }],
    ['fractional over', { innings: 1, over: 1.5, bucket: '0-5' }],
    ['string over', { innings: 1, over: '1', bucket: '0-5' }],
    ['missing fields', {}],
  ])('400 for %s', async (_name, body) => {
    const res = await predict(fan.token, body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('locks an over at its first ball, even when that ball is a wide', async () => {
    await ingestAll(dots(6)); // over 0 done; over 1 has no balls yet
    await predict(fan.token, { innings: 1, over: 1, bucket: '0-5' }).expect(201);

    const other = await makeUser('Other');
    await ingestBall(M, { extra: 'wide' }); // first delivery of over 1
    const res = await predict(other.token, { innings: 1, over: 1, bucket: '0-5' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LOCKED');

    // Later overs are still open.
    await predict(other.token, { innings: 1, over: 2, bucket: '0-5' }).expect(201);
  });

  it('409 for a second prediction on the same over, even with another bucket', async () => {
    await predict(fan.token, { innings: 1, over: 3, bucket: '0-5' }).expect(201);
    const res = await predict(fan.token, { innings: 1, over: 3, bucket: '11+' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DUPLICATE');
    expect(await Prediction.countDocuments()).toBe(1);

    // Another fan can predict the same over.
    const other = await makeUser('Other');
    await predict(other.token, { innings: 1, over: 3, bucket: '0-5' }).expect(201);
  });

  it('400 NO_SUCH_OVER past maxOvers', async () => {
    const res = await predict(fan.token, { innings: 1, over: 5, bucket: '0-5' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('NO_SUCH_OVER');
  });

  it('400 NO_SUCH_OVER for an over the ended innings never reached', async () => {
    await ingestAll(Array.from({ length: 10 }, () => ({ wicket: true }))); // all out in over 1
    const res = await predict(fan.token, { innings: 1, over: 3, bucket: '0-5' });
    expect(res.body.error.code).toBe('NO_SUCH_OVER');
    // An over it did reach is locked instead.
    const locked = await predict(fan.token, { innings: 1, over: 1, bucket: '0-5' });
    expect(locked.body.error.code).toBe('LOCKED');
    // Innings 2 is open.
    await predict(fan.token, { innings: 2, over: 0, bucket: '0-5' }).expect(201);
  });

  it('allows predicting innings 2 while innings 1 is in progress', async () => {
    await ingestAll(dots(3));
    await predict(fan.token, { innings: 2, over: 4, bucket: '11+' }).expect(201);
  });

  it('predictions belong to the cycle, so the same over can be predicted again next cycle', async () => {
    await predict(fan.token, { innings: 1, over: 2, bucket: '0-5' }).expect(201);
    await startNewCycle(M);
    const res = await predict(fan.token, { innings: 1, over: 2, bucket: '6-10' });
    expect(res.status).toBe(201);
    expect(res.body.prediction.cycle).toBe(2);
  });
});

describe('over scoring', () => {
  it('counts extras in the over runs (wides push 2 runs into the 6-10 bucket)', async () => {
    const exact = await makeUser('Exact');
    const legalOnly = await makeUser('LegalOnly');
    await predict(exact.token, { innings: 1, over: 0, bucket: '6-10' }).expect(201);
    await predict(legalOnly.token, { innings: 1, over: 0, bucket: '0-5' }).expect(201);

    // 4 wides (4) + 1 + 1 + four dots = 6 runs; without extras it would be 2.
    await ingestAll([
      { extra: 'wide' },
      { runs: 1 },
      { extra: 'wide' },
      { extra: 'wide' },
      { runs: 1 },
      { extra: 'wide' },
      ...dots(4),
    ]);

    const byUser = async (u) => Prediction.findOne({ userId: u.user._id }).lean();
    expect(await byUser(exact)).toMatchObject({
      overRuns: 6,
      actualBucket: '6-10',
      points: 10,
      scoredAt: expect.any(Date),
    });
    expect(await byUser(legalOnly)).toMatchObject({ points: 3 });
  });

  it('does not score before the 6th legal ball', async () => {
    await predict(fan.token, { innings: 1, over: 0, bucket: '0-5' }).expect(201);
    await ingestAll([...dots(5), { extra: 'wide' }, { extra: 'noball' }]);
    expect((await Prediction.findOne().lean()).scoredAt).toBeNull();
    await ingestBall(M, { runs: 0 });
    expect((await Prediction.findOne().lean()).points).toBe(10); // 2 extras -> 0-5
  });

  it('scores adjacent buckets in both directions, and 0 for two buckets away', async () => {
    const below = await makeUser('Below');
    const above = await makeUser('Above');
    const far = await makeUser('Far');
    const farBack = await makeUser('FarBack');
    // Over 0 -> 8 runs (6-10). Over 1 -> 12 runs (11+).
    await predict(below.token, { innings: 1, over: 0, bucket: '0-5' });
    await predict(above.token, { innings: 1, over: 0, bucket: '11+' });
    await predict(far.token, { innings: 1, over: 1, bucket: '0-5' });
    await predict(farBack.token, { innings: 1, over: 1, bucket: '6-10' });

    await ingestAll([{ runs: 4 }, { runs: 4 }, ...dots(4)]);
    await ingestAll([{ runs: 6 }, { runs: 6 }, ...dots(4)]);

    const points = async (u) => (await Prediction.findOne({ userId: u.user._id })).points;
    expect(await points(below)).toBe(3); // predicted lower than actual
    expect(await points(above)).toBe(3); // predicted higher than actual
    expect(await points(far)).toBe(0); // 0-5 vs 11+
    expect(await points(farBack)).toBe(3); // 6-10 vs 11+
  });

  it('scores the last over when the innings ends mid-over', async () => {
    await predict(fan.token, { innings: 1, over: 1, bucket: '0-5' });
    await ingestAll([...dots(6), ...Array.from({ length: 10 }, () => ({ wicket: true }))]);
    // Wickets 1..6 end over 1, 7..10 fall in over 2 (ends mid-over).
    expect((await Prediction.findOne().lean()).points).toBe(10);

    const other = await makeUser('Other');
    await startNewCycle(M);
    await predict(other.token, { innings: 1, over: 0, bucket: '6-10' });
    await ingestAll(Array.from({ length: 3 }, () => ({ runs: 2 })));
    await ingestAll(Array.from({ length: 10 }, () => ({ wicket: true }))); // all out at 2.1
    const p = await Prediction.findOne({ userId: other.user._id }).lean();
    expect(p).toMatchObject({ overRuns: 6, points: 10 });
  });

  it('is idempotent: re-running scoreOver changes nothing and broadcasts nothing', async () => {
    await predict(fan.token, { innings: 1, over: 0, bucket: '0-5' });
    await ingestAll(dots(6));
    const first = await Prediction.findOne().lean();
    expect(first.points).toBe(10);

    const { events, off } = watchLeaderboard();
    const key = { matchId: M, cycle: 1, innings: 1, over: 0 };
    expect(await scoreOver(key)).toBe(0);
    expect(await scoreOver(key)).toBe(0);
    off();

    const again = await Prediction.findOne().lean();
    expect(again.scoredAt).toEqual(first.scoredAt);
    expect(again.points).toBe(10);
    expect(events).toHaveLength(0);
  });

  it('runs concurrent re-scoring of the same over only once', async () => {
    await predict(fan.token, { innings: 1, over: 0, bucket: '0-5' });
    await ingestAll(dots(5));
    // Run several scorers at once against the 6th ball's over.
    await ingestBall(M, { runs: 0 });
    const key = { matchId: M, cycle: 1, innings: 1, over: 0 };
    const results = await Promise.all([scoreOver(key), scoreOver(key), scoreOver(key)]);
    expect(results).toEqual([0, 0, 0]);
    expect(await Prediction.countDocuments({ scoredAt: { $ne: null } })).toBe(1);
  });

  it('publishes a leaderboard event after scoring, after the ball itself', async () => {
    await predict(fan.token, { innings: 1, over: 0, bucket: '0-5' });
    const types = [];
    const off = getHub().subscribe(M, (json) => types.push(JSON.parse(json)));
    await ingestAll(dots(6));
    off();

    const lastBall = types.findLastIndex((m) => m.type === 'ball');
    const board = types.findIndex((m) => m.type === 'leaderboard');
    expect(board).toBeGreaterThan(lastBall);
    expect(types[board]).toMatchObject({
      over: { cycle: 1, innings: 1, over: 0, overRuns: 0, actualBucket: '0-5' },
      leaderboard: [{ rank: 1, name: 'Fan', points: 10, exact: 1, predictions: 1 }],
      serverTs: expect.any(Number),
    });
  });

  it('publishes no leaderboard event for an over nobody predicted', async () => {
    const { events, off } = watchLeaderboard();
    await ingestAll(dots(6));
    off();
    expect(events).toHaveLength(0);
  });
});

describe('leaderboard', () => {
  /** Inserts already-scored predictions directly, one per over. */
  async function scored(user, pointsList) {
    let over = 0;
    for (const points of pointsList) {
      await Prediction.create({
        userId: user.user._id,
        matchId: M,
        cycle: 1,
        innings: 1,
        over: over++,
        bucket: '0-5',
        points,
        scoredAt: new Date(),
      });
    }
  }

  it('orders by points, breaks ties by exact hits, and shares ranks on full ties', async () => {
    const [ann, bob, cat, dan, eve] = await Promise.all(
      ['Ann', 'Bob', 'Cat', 'Dan', 'Eve'].map(makeUser),
    );
    await scored(ann, [10, 10]); // 20
    await scored(bob, [10, 3]); // 13, 1 exact
    await scored(cat, [10, 3, 0]); // 13, 1 exact -> tie with Bob
    await scored(dan, [3, 3, 3, 3, 0]); // 12
    await scored(eve, [10]); // 10

    const res = await request(app).get(`/api/matches/${M}/leaderboard`).expect(200);
    const rows = res.body.leaderboard;
    expect(rows.map((r) => [r.rank, r.name, r.points])).toEqual([
      [1, 'Ann', 20],
      [2, 'Bob', 13],
      [2, 'Cat', 13],
      [4, 'Dan', 12],
      [5, 'Eve', 10],
    ]);
    expect(rows[2]).toMatchObject({ exact: 1, predictions: 3, userId: cat.user._id.toString() });
  });

  it('uses exact hits to split equal points', async () => {
    const [ann, bob] = await Promise.all(['Ann', 'Bob'].map(makeUser));
    await scored(ann, Array(10).fill(3)); // 30 points from 10 adjacent hits
    await scored(bob, [10, 10, 10]); // 30 points from 3 exact hits

    const rows = await leaderboard(M, 1);
    expect(rows.map((r) => [r.rank, r.name, r.points, r.exact])).toEqual([
      [1, 'Bob', 30, 3],
      [2, 'Ann', 30, 0],
    ]);
  });

  it('ignores unscored predictions and never exposes emails', async () => {
    const anon = await User.create({ email: 'secret@x.com', passwordHash: 'x' });
    await Prediction.create({
      userId: anon._id,
      matchId: M,
      cycle: 1,
      innings: 1,
      over: 0,
      bucket: '0-5',
      points: 10,
      scoredAt: new Date(),
    });
    await predict(fan.token, { innings: 1, over: 1, bucket: '0-5' }); // unscored

    const rows = await leaderboard(M, 1);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe(`Fan ${anon._id.toString().slice(-4)}`);
    expect(JSON.stringify(rows)).not.toContain('secret');
  });

  it('counts the current cycle only, so the board starts fresh when the match restarts', async () => {
    const ann = await makeUser('Ann');
    await scored(ann, [10, 10]);
    await startNewCycle(M);
    await request(app).get(`/api/matches/${M}/leaderboard`).expect(200, { leaderboard: [] });
    expect(await leaderboard(M, 1)).toEqual([expect.objectContaining({ name: 'Ann', points: 20 })]);
  });

  it('is empty for a match with no scored predictions, and 404 for an unknown match', async () => {
    await request(app).get(`/api/matches/${M}/leaderboard`).expect(200, { leaderboard: [] });
    await request(app).get('/api/matches/nope/leaderboard').expect(404);
  });
});
