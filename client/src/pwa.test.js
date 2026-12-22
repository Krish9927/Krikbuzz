import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { CACHED_API, pwaOptions } from '../vite.config.js';

const pattern = pwaOptions.workbox.runtimeCaching[0].urlPattern;
const req = (path, method = 'GET', origin = 'https://krikbuzz-api.onrender.com') => ({
  url: new URL(path, origin),
  request: { method },
});

describe('PWA config', () => {
  it('loads the notification click handler into the service worker', () => {
    expect(pwaOptions.workbox.importScripts).toEqual(['sw-notify.js']);
    const handler = readFileSync('public/sw-notify.js', 'utf8');
    expect(handler).toMatch(/addEventListener\('notificationclick'/);
    expect(handler).toMatch(/clients\.openWindow/);
  });

  it('has an installable manifest', () => {
    const { manifest } = pwaOptions;
    expect(manifest.name).toBe('Krikbuzz Live');
    expect(manifest.display).toBe('standalone');
    expect(manifest.icons.map((i) => i.sizes)).toEqual(
      expect.arrayContaining(['192x192', '512x512']),
    );
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true);
  });

  it('opens any page route offline but never answers the API or socket with the shell', () => {
    const deny = pwaOptions.workbox.navigateFallbackDenylist;
    expect(pwaOptions.workbox.navigateFallback).toBe('/index.html');
    expect(deny.some((r) => r.test('/api/matches'))).toBe(true);
    expect(deny.some((r) => r.test('/ws'))).toBe(true);
    expect(deny.some((r) => r.test('/match/demo'))).toBe(false);
  });

  it.each([
    ['/api/matches', true],
    ['/api/matches/demo/balls', true],
    ['/api/matches/demo/leaderboard', true],
    ['/api/matches/demo/summaries', true],
    ['/api/me', false],
    ['/api/matches/demo/chat', false],
    ['/api/matches/demo/predictions/mine', false],
    ['/api/health', false],
  ])('caches %s for offline: %s', (path, cached) => {
    expect(pattern(req(path))).toBe(cached);
    expect(CACHED_API.test(path)).toBe(cached);
  });

  it('caches the API on any origin, GET only', () => {
    expect(pattern(req('/api/matches', 'GET', 'http://localhost:5173'))).toBe(true);
    expect(pattern(req('/api/matches', 'POST'))).toBe(false);
  });
});
