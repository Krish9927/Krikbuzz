import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { originMatcher } from '../src/middleware/cors.js';

const ORIGINS = 'https://krikbuzz.vercel.app, https://krikbuzz-*.vercel.app/';

describe('originMatcher', () => {
  const allowed = originMatcher(ORIGINS);

  it('matches exact origins and one-label wildcards', () => {
    expect(allowed.configured).toBe(true);
    expect(allowed('https://krikbuzz.vercel.app')).toBe(true);
    expect(allowed('https://krikbuzz-git-feat-x-me.vercel.app')).toBe(true);
    expect(allowed('https://evil.vercel.app')).toBe(false);
    expect(allowed('https://krikbuzz.vercel.app.evil.com')).toBe(false);
    expect(allowed('https://a.b.krikbuzz-x.vercel.app')).toBe(false);
    expect(allowed('http://krikbuzz.vercel.app')).toBe(false); // scheme matters
    expect(allowed(undefined)).toBe(false);
  });

  it('allows nothing when the list is empty', () => {
    const none = originMatcher('');
    expect(none.configured).toBe(false);
    expect(none('https://krikbuzz.vercel.app')).toBe(false);
  });
});

describe('CORS (contract)', () => {
  const app = createApp({ corsOrigins: ORIGINS });

  it('answers a preflight from an allowed origin', async () => {
    const res = await request(app)
      .options('/api/matches/demo/chat')
      .set('Origin', 'https://krikbuzz.vercel.app')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'authorization,content-type');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('https://krikbuzz.vercel.app');
    expect(res.headers['access-control-allow-headers']).toMatch(/Authorization/);
    expect(res.headers['access-control-allow-methods']).toMatch(/POST/);
    expect(res.headers.vary).toMatch(/Origin/);
  });

  it('adds the origin and exposes Retry-After on normal responses', async () => {
    const res = await request(app).get('/api/health').set('Origin', 'https://krikbuzz.vercel.app');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
    expect(res.headers['access-control-allow-origin']).toBe('https://krikbuzz.vercel.app');
    expect(res.headers['access-control-expose-headers']).toBe('Retry-After');
  });

  it('sends no CORS headers to other origins or without CORS_ORIGINS', async () => {
    const evil = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    expect(evil.headers['access-control-allow-origin']).toBeUndefined();

    const plain = await request(createApp({ corsOrigins: '' }))
      .get('/api/health')
      .set('Origin', 'https://krikbuzz.vercel.app');
    expect(plain.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('does not answer preflights from unknown origins', async () => {
    const res = await request(app)
      .options('/api/health')
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'GET');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});
