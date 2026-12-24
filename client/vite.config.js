import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Public, read-only API calls the service worker may answer from its cache when the network is
 * down (the match list, balls, board and summaries). Matched by path on any origin, because in
 * production the API lives on another host. Anything with a login (/api/me) or a body is skipped.
 */
export const CACHED_API = /^\/api\/matches(\/[^/]+\/(balls|leaderboard|summaries))?$/;

export const pwaOptions = {
  registerType: 'autoUpdate',
  injectRegister: 'auto',
  includeAssets: ['favicon.png', 'apple-touch-icon.png'],
  manifest: {
    name: 'Krikbuzz Live',
    short_name: 'Krikbuzz',
    description: 'Live cricket scores, ball by ball, with predictions, chat and Ask the match.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0b1411',
    theme_color: '#0b1411',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  workbox: {
    // App shell: every built asset is precached, and any page route opens index.html offline.
    globPatterns: ['**/*.{js,css,html,png,svg,ico,webmanifest}'],
    navigateFallback: '/index.html',
    navigateFallbackDenylist: [/^\/api\//, /^\/ws/],
    cleanupOutdatedCaches: true,
    // Opens (or focuses) the match when a match-alert notification is clicked.
    importScripts: ['sw-notify.js'],
    runtimeCaching: [
      {
        // Workbox serialises this function into the service worker, so it must be self-contained.
        urlPattern: ({ url, request }) =>
          request.method === 'GET' &&
          /^\/api\/matches(\/[^/]+\/(balls|leaderboard|summaries))?$/.test(url.pathname),
        handler: 'NetworkFirst',
        options: {
          cacheName: 'krikbuzz-api',
          networkTimeoutSeconds: 4,
          expiration: { maxEntries: 50, maxAgeSeconds: 7 * 24 * 60 * 60 },
          cacheableResponse: { statuses: [200] },
        },
      },
    ],
  },
};

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '..', '');
  const target = env.VITE_API_URL || 'http://localhost:4000';
  return {
    envDir: '..',
    plugins: [react(), VitePWA(pwaOptions)],
    server: {
      port: 5173,
      proxy: {
        '/api': target,
        '/ws': { target: target.replace(/^http/, 'ws'), ws: true },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.js'],
      // The first test of a file also pays for jsdom and module warm-up; on a busy machine that
      // can pass 5 s. Same limit as the server: fail on real hangs, not slowness.
      testTimeout: 15_000,
    },
  };
});
