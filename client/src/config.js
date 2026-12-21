// Where the browser finds the API and the live feed.
//
// - `vite dev`: always same-origin. Vite proxies /api and /ws to VITE_API_URL (vite.config.js).
// - Built client (Vercel etc.): VITE_API_URL is the API's public origin, e.g.
//   https://krikbuzz-api.onrender.com, and VITE_WS_URL the feed, e.g.
//   wss://krikbuzz-api.onrender.com/ws. VITE_WS_URL is optional: it is derived from VITE_API_URL
//   (https -> wss). With neither set the built client is same-origin too.

const trimSlash = (s) => (s || '').trim().replace(/\/+$/, '');

/** Resolves { apiBase, wsUrl } from Vite's env and the page location. Pure, for tests. */
export function resolveEndpoints(env, location) {
  const apiBase = env.DEV ? '' : trimSlash(env.VITE_API_URL);
  let ws = env.DEV ? '' : trimSlash(env.VITE_WS_URL);
  if (!ws && apiBase) ws = `${apiBase.replace(/^http/, 'ws')}/ws`;
  if (!ws) ws = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
  return { apiBase, wsUrl: ws };
}

export const API_BASE = resolveEndpoints(import.meta.env, window.location).apiBase;

export function wsUrl() {
  return resolveEndpoints(import.meta.env, window.location).wsUrl;
}
