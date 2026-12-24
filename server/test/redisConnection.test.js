import { once } from 'node:events';
import { createServer } from 'node:net';
import { describe, it, expect, vi } from 'vitest';
import { connectRedis, connectRedisOrNull } from '../src/redis/connection.js';

/** A URL on a port that was just free, so nothing answers there. */
async function deadUrl() {
  const srv = createServer().listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return `redis://127.0.0.1:${port}`;
}

const options = (url) => ({ url, startupRetries: 1, log: { warn: vi.fn(), error: vi.fn() } });

describe('Redis missing at startup', () => {
  it('connectRedis fails with a clear message', async () => {
    await expect(connectRedis(options(await deadUrl()))).rejects.toThrow(/Redis is not reachable/);
  });

  it('connectRedisOrNull warns and returns null', async () => {
    const opts = options(await deadUrl());
    expect(await connectRedisOrNull(opts)).toBeNull();
    expect(opts.log.warn).toHaveBeenCalledWith(expect.stringContaining('WITHOUT Redis'));
  });

  it('connectRedisOrNull still throws on other errors', async () => {
    const opts = options('http://not-redis');
    await expect(connectRedisOrNull(opts)).rejects.toThrow();
    expect(opts.log.warn).not.toHaveBeenCalled();
  });
});
