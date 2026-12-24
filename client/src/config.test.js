import { describe, it, expect } from 'vitest';
import { resolveEndpoints } from './config.js';

const page = { protocol: 'https:', host: 'krikbuzz.vercel.app' };

describe('resolveEndpoints', () => {
  it('is same-origin in dev (the Vite proxy forwards to VITE_API_URL)', () => {
    const env = { DEV: true, VITE_API_URL: 'http://localhost:4000', VITE_WS_URL: 'ws://x/ws' };
    expect(resolveEndpoints(env, { protocol: 'http:', host: 'localhost:5173' })).toEqual({
      apiBase: '',
      wsUrl: 'ws://localhost:5173/ws',
    });
  });

  it('uses VITE_API_URL and VITE_WS_URL in a build', () => {
    const env = {
      DEV: false,
      VITE_API_URL: 'https://krikbuzz-api.onrender.com/',
      VITE_WS_URL: 'wss://krikbuzz-api.onrender.com/ws',
    };
    expect(resolveEndpoints(env, page)).toEqual({
      apiBase: 'https://krikbuzz-api.onrender.com',
      wsUrl: 'wss://krikbuzz-api.onrender.com/ws',
    });
  });

  it('derives wss from an https VITE_API_URL when VITE_WS_URL is not set', () => {
    const env = { DEV: false, VITE_API_URL: 'https://api.example.com' };
    expect(resolveEndpoints(env, page).wsUrl).toBe('wss://api.example.com/ws');
  });

  it('falls back to same-origin (wss on https) with nothing set', () => {
    expect(resolveEndpoints({ DEV: false }, page)).toEqual({
      apiBase: '',
      wsUrl: 'wss://krikbuzz.vercel.app/ws',
    });
  });
});
