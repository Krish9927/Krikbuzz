import { vi } from 'vitest';

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * Stubs global fetch with route handlers: { 'POST /api/auth/login': (body) => [status, json] }.
 * Unknown routes answer 404. Returns the vi.fn so calls can be inspected.
 */
export function mockFetch(routes) {
  const fn = vi.fn(async (url, init = {}) => {
    const path = new URL(url, 'http://localhost').pathname;
    const handler = routes[`${init.method ?? 'GET'} ${path}`];
    if (!handler) return json(404, { error: { code: 'NOT_FOUND', message: 'Not found' } });
    const body = init.body ? JSON.parse(init.body) : undefined;
    const result = await handler(body, init);
    if (result instanceof Error) throw result;
    return json(...result);
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

/** Body sent in the n-th call to a path. */
export const sentBody = (fn, path, n = 0) =>
  JSON.parse(fn.mock.calls.filter(([url]) => url.endsWith(path))[n][1].body);
