import { describe, it, expect, vi, afterEach } from 'vitest';
import { startKeepAlive } from '../src/lib/keepAlive.js';

const quiet = { log: () => {}, warn: vi.fn() };

afterEach(() => vi.useRealTimers());

describe('startKeepAlive', () => {
  it('does nothing without a url', () => {
    const fetchImpl = vi.fn();
    const stop = startKeepAlive({ url: undefined, fetchImpl, log: quiet });
    expect(typeof stop).toBe('function');
    stop();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('pings the url every interval until stopped', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const stop = startKeepAlive({
      url: 'https://x/api/health',
      intervalMs: 1000,
      fetchImpl,
      log: quiet,
    });
    expect(fetchImpl).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://x/api/health');
    stop();
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('logs failures and keeps going', async () => {
    vi.useFakeTimers();
    const log = { log: () => {}, warn: vi.fn() };
    const fetchImpl = vi
      .fn()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce({ ok: false, status: 502 })
      .mockResolvedValue({ ok: true, status: 200 });
    const stop = startKeepAlive({ url: 'https://x/h', intervalMs: 1000, fetchImpl, log });
    await vi.advanceTimersByTimeAsync(3000);
    expect(log.warn.mock.calls.map((c) => c[0])).toEqual([
      '[keepalive] https://x/h failed: ECONNRESET',
      '[keepalive] https://x/h answered 502',
    ]);
    stop();
  });
});
