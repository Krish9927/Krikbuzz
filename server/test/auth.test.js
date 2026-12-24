import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { requireAuth, requireRole } from '../src/middleware/auth.js';
import { seedAdmin } from '../src/seed.js';

const app = createApp({
  extend: (a) =>
    a.get('/api/test/admin-only', requireAuth, requireRole('admin'), (req, res) =>
      res.json({ ok: true }),
    ),
});

const fan = { name: 'Rohit', email: 'Fan@Example.com', password: 'password123' };

const signup = (body) => request(app).post('/api/auth/signup').send(body);
const login = (body) => request(app).post('/api/auth/login').send(body);
const bearer = (token) => ({ Authorization: `Bearer ${token}` });

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

describe('POST /api/auth/signup', () => {
  it('201: creates a fan, lowercases the email and returns a token', async () => {
    const res = await signup(fan);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      token: expect.any(String),
      user: {
        id: expect.any(String),
        name: 'Rohit',
        email: 'fan@example.com',
        role: 'fan',
        badges: { master: 0, pro: 0, specialist: 0 },
        badge: null,
      },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);

    const stored = await User.findOne({ email: 'fan@example.com' });
    expect(stored.passwordHash).not.toBe(fan.password);
  });

  it('409: duplicate email, ignoring case and spaces', async () => {
    await signup(fan).expect(201);
    const res = await signup({ ...fan, email: '  FAN@example.COM ' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
    expect(await User.countDocuments()).toBe(1);
  });

  it.each([
    ['missing name', { email: 'a@b.co', password: 'password123' }],
    ['blank name', { name: '   ', email: 'a@b.co', password: 'password123' }],
    ['missing email', { name: 'Rohit', password: 'password123' }],
    ['invalid email', { name: 'Rohit', email: 'not-an-email', password: 'password123' }],
    ['short password', { name: 'Rohit', email: 'a@b.co', password: 'short' }],
    ['missing password', { name: 'Rohit', email: 'a@b.co' }],
    ['empty body', {}],
  ])('400: %s', async (_name, body) => {
    const res = await signup(body);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details.length).toBeGreaterThan(0);
  });

  it('400: malformed JSON', async () => {
    const res = await request(app)
      .post('/api/auth/signup')
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('ignores role:"admin" in the body and creates a fan', async () => {
    const res = await signup({ ...fan, role: 'admin' });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('fan');
    expect((await User.findOne({ email: 'fan@example.com' })).role).toBe('fan');
  });
});

describe('POST /api/auth/login', () => {
  beforeEach(async () => {
    await signup(fan).expect(201);
  });

  it('200: correct credentials (email in any case) return a token and user', async () => {
    const res = await login({ email: 'FAN@example.com', password: fan.password });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: 'fan@example.com', role: 'fan' });
    expect(jwt.verify(res.body.token, process.env.JWT_SECRET).sub).toBe(res.body.user.id);
  });

  it('401: wrong password', async () => {
    const res = await login({ email: fan.email, password: 'wrong-password' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('401: unknown email, with the same error as a wrong password', async () => {
    const res = await login({ email: 'nobody@example.com', password: fan.password });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('400: bad body', async () => {
    const res = await login({ email: 'fan@example.com' });
    expect(res.status).toBe(400);
  });
});

describe('GET /api/me', () => {
  it('200: returns the current user', async () => {
    const { body } = await signup(fan);
    const res = await request(app).get('/api/me').set(bearer(body.token));

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: body.user });
  });

  it('401: no token', async () => {
    const res = await request(app).get('/api/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('401: malformed, wrongly signed or expired token', async () => {
    const { body } = await signup(fan);
    const id = body.user.id;
    const tokens = [
      'not-a-jwt',
      jwt.sign({ sub: id }, 'other-secret'),
      jwt.sign({ sub: id }, process.env.JWT_SECRET, { expiresIn: -10 }),
    ];
    for (const token of tokens) {
      await request(app).get('/api/me').set(bearer(token)).expect(401);
    }
    await request(app).get('/api/me').set('Authorization', body.token).expect(401); // no "Bearer"
  });

  it('401: token of a deleted user', async () => {
    const { body } = await signup(fan);
    await User.deleteMany({});
    await request(app).get('/api/me').set(bearer(body.token)).expect(401);
  });
});

describe('requireRole("admin")', () => {
  const route = '/api/test/admin-only';

  it('401: no token', async () => {
    await request(app).get(route).expect(401);
  });

  it('403: a fan is forbidden', async () => {
    const { body } = await signup(fan);
    const res = await request(app).get(route).set(bearer(body.token));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('200: an admin is allowed', async () => {
    await seedAdmin({ email: 'admin@example.com', password: 'adminpass123' });
    const { body } = await login({ email: 'admin@example.com', password: 'adminpass123' });
    await request(app).get(route).set(bearer(body.token)).expect(200, { ok: true });
  });

  it('re-reads the role from the database (promotion and demotion apply at once)', async () => {
    const { body } = await signup(fan);
    const auth = bearer(body.token);

    await User.updateOne({ email: 'fan@example.com' }, { role: 'admin' });
    await request(app).get(route).set(auth).expect(200);

    await User.updateOne({ email: 'fan@example.com' }, { role: 'fan' });
    await request(app).get(route).set(auth).expect(403);
  });
});

describe('seedAdmin', () => {
  it('creates the admin when missing, with a lowercased email', async () => {
    expect(await seedAdmin({ email: 'Admin@Example.com', password: 'adminpass123' })).toBe(true);
    const admin = await User.findOne({ email: 'admin@example.com' });
    expect(admin.role).toBe('admin');
  });

  it('does nothing when the admin already exists', async () => {
    await seedAdmin({ email: 'admin@example.com', password: 'adminpass123' });
    expect(await seedAdmin({ email: 'admin@example.com', password: 'different123' })).toBe(false);
    expect(await User.countDocuments()).toBe(1);
    // The original password still works.
    await login({ email: 'admin@example.com', password: 'adminpass123' }).expect(200);
  });

  it('two instances seeding at the same moment create one admin and neither fails', async () => {
    const results = await Promise.all([
      seedAdmin({ email: 'admin@example.com', password: 'adminpass123' }),
      seedAdmin({ email: 'admin@example.com', password: 'adminpass123' }),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await User.countDocuments({ email: 'admin@example.com' })).toBe(1);
  });

  it('does nothing when ADMIN_EMAIL or ADMIN_PASSWORD is not set', async () => {
    expect(await seedAdmin({ email: undefined, password: 'x' })).toBe(false);
    expect(await seedAdmin({ email: 'admin@example.com', password: '' })).toBe(false);
    expect(await User.countDocuments()).toBe(0);
  });
});
