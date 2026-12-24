import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { ensureMatch } from '../src/lib/matches.js';
import { Match } from '../src/models/Match.js';
import { createSimulator, disposeAllSimulators } from '../src/sim/simulator.js';
import { seedAdmin } from '../src/seed.js';

const app = createApp();
const url = '/api/matches/demo/simulate';
let adminToken;
let fanToken;

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  await ensureMatch({ id: 'demo', title: 'Demo', teams: ['A', 'B'], maxOvers: 2 });
  createSimulator({ matchId: 'demo', intervalMs: 60_000 });

  await seedAdmin({ email: 'admin@example.com', password: 'adminpass123' });
  const admin = await request(app)
    .post('/api/auth/login')
    .send({ email: 'admin@example.com', password: 'adminpass123' });
  adminToken = admin.body.token;
  const fan = await request(app)
    .post('/api/auth/signup')
    .send({ name: 'Fan', email: 'fan@example.com', password: 'password123' });
  fanToken = fan.body.token;
});
afterEach(disposeAllSimulators);

const post = (body, token) => {
  const req = request(app).post(url).send(body);
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

describe('POST /api/matches/:id/simulate', () => {
  it('401 without a token', async () => {
    const res = await post({ action: 'start' });
    expect(res.status).toBe(401);
  });

  it('403 for a fan', async () => {
    const res = await post({ action: 'start' }, fanToken);
    expect(res.status).toBe(403);
    expect((await Match.findById('demo')).simulator.running).toBe(true); // untouched default
  });

  it('200 start and stop for an admin', async () => {
    let res = await post({ action: 'start' }, adminToken);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      simulator: { matchId: 'demo', running: true, intervalMs: 60_000 },
    });

    res = await post({ action: 'stop' }, adminToken);
    expect(res.status).toBe(200);
    expect(res.body.simulator.running).toBe(false);
    expect((await Match.findById('demo')).simulator.running).toBe(false);
  });

  it('200 speed changes the interval', async () => {
    const res = await post({ action: 'speed', intervalMs: 500 }, adminToken);
    expect(res.status).toBe(200);
    expect(res.body.simulator.intervalMs).toBe(500);
  });

  it('200 reset starts a new cycle', async () => {
    const res = await post({ action: 'reset' }, adminToken);
    expect(res.status).toBe(200);
    expect((await Match.findById('demo')).cycle).toBe(2);
  });

  it.each([
    ['unknown action', { action: 'pause' }],
    ['missing action', {}],
    ['speed without intervalMs', { action: 'speed' }],
    ['speed too fast', { action: 'speed', intervalMs: 10 }],
    ['speed not a number', { action: 'speed', intervalMs: '500' }],
  ])('400 for %s', async (_name, body) => {
    const res = await post(body, adminToken);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('404 for a match without a simulator', async () => {
    const res = await request(app)
      .post('/api/matches/unknown/simulate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'start' });
    expect(res.status).toBe(404);
  });
});
