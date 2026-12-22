import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useMatchSocket, backoffDelay } from './useMatchSocket.js';
import { MockWebSocket, ball } from '../test/MockWebSocket.js';

const opts = (extra) => ({
  WebSocketImpl: MockWebSocket,
  url: 'ws://test/ws',
  random: () => 0.5, // jitter in the middle: delay = 3/4 of the cap
  baseMs: 1000,
  maxMs: 8000,
  ...extra,
});
const seqs = (result) => result.current.balls.map((b) => b.seq);
const match = { id: 'demo', title: 'Demo', lastSeq: 0 };

function goLive(ws, balls = []) {
  ws.serverSend({ type: 'hello', matchId: 'demo', match });
  for (const b of balls) ws.serverSend({ type: 'ball', ball: b, replay: true });
  ws.serverSend({ type: 'live', lastSeq: balls.at(-1)?.seq ?? 0 });
}

beforeEach(() => {
  MockWebSocket.reset();
  vi.useFakeTimers();
});

describe('useMatchSocket', () => {
  it('connects with matchId and since, and goes live', () => {
    const { result } = renderHook(() => useMatchSocket('demo', opts({ initialSince: 40 })));
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(MockWebSocket.last.url.startsWith('ws://test/ws?')).toBe(true);
    expect(MockWebSocket.last.params).toEqual({ matchId: 'demo', since: '40' });
    expect(result.current.status).toBe('connecting');

    goLive(MockWebSocket.last, [ball(41), ball(42)]);
    expect(result.current.status).toBe('live');
    expect(result.current.match).toEqual(match);
    expect(seqs(result)).toEqual([41, 42]);
    expect(result.current.lastSeq).toBe(42);
  });

  it('reconnects from lastSeq once when balls are missing inside a cycle', () => {
    const { result } = renderHook(() => useMatchSocket('demo', opts()));
    const first = MockWebSocket.last;
    goLive(first, [ball(1, { cycle: 1 }), ball(2, { cycle: 1 })]);
    first.serverSend({ type: 'ball', ball: ball(5, { cycle: 1 }) }); // 3 and 4 missing
    expect(seqs(result)).toEqual([1, 2]);
    expect(first.closedByClient).toBe(true);
    expect(result.current.status).toBe('reconnecting');

    act(() => vi.advanceTimersByTime(750));
    const second = MockWebSocket.last;
    expect(second).not.toBe(first);
    expect(second.params.since).toBe('2');
    goLive(
      second,
      [3, 4, 5].map((n) => ball(n, { cycle: 1 })),
    );
    expect(seqs(result)).toEqual([1, 2, 3, 4, 5]);

    // If the server really has no such balls, the gap is accepted after one retry.
    second.serverSend({ type: 'ball', ball: ball(9, { cycle: 1 }) });
    expect(MockWebSocket.instances).toHaveLength(2); // waiting to reconnect
    act(() => vi.advanceTimersByTime(750));
    const third = MockWebSocket.last;
    expect(third.params.since).toBe('5');
    goLive(third, [ball(9, { cycle: 1 })]);
    expect(seqs(result)).toEqual([1, 2, 3, 4, 5, 9]);
    expect(MockWebSocket.instances).toHaveLength(3);
  });

  it('accepts a gap at the start of a new cycle (older cycles deleted by retention)', () => {
    const { result } = renderHook(() => useMatchSocket('demo', opts({ initialSince: 2 })));
    const ws = MockWebSocket.last;
    goLive(ws, [ball(40, { cycle: 3 }), ball(41, { cycle: 3 })]); // 3..39 no longer exist
    ws.serverSend({ type: 'ball', ball: ball(60, { cycle: 4 }) });
    expect(seqs(result)).toEqual([40, 41, 60]);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('sends the token when given', () => {
    renderHook(() => useMatchSocket('demo', opts({ token: 'jwt' })));
    expect(MockWebSocket.last.params.token).toBe('jwt');
  });

  it('dedupes by seq: repeated or older balls are ignored', () => {
    const { result } = renderHook(() => useMatchSocket('demo', opts()));
    const ws = MockWebSocket.last;
    goLive(ws, [ball(1), ball(2)]);
    ws.serverSend({ type: 'ball', ball: ball(2) });
    ws.serverSend({ type: 'ball', ball: ball(1) });
    ws.serverSend({ type: 'ball', ball: ball(3), match: { ...match, lastSeq: 3 } });
    expect(seqs(result)).toEqual([1, 2, 3]);
    expect(result.current.match.lastSeq).toBe(3);
  });

  it('reconnects with since=<last seq> after a drop, with no duplicates or gaps', () => {
    const { result } = renderHook(() => useMatchSocket('demo', opts()));
    const first = MockWebSocket.last;
    goLive(first, [ball(1), ball(2), ball(3)]);

    first.serverClose(1006);
    expect(result.current.status).toBe('reconnecting');

    // First retry after 750 ms (cap 1000, jitter 0.5).
    vi.advanceTimersByTime(749);
    expect(MockWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(MockWebSocket.instances).toHaveLength(2);

    const second = MockWebSocket.last;
    expect(second.params).toEqual({ matchId: 'demo', since: '3' });

    // The server replays from since; an overlapping ball must not be duplicated.
    second.serverSend({ type: 'hello', matchId: 'demo', match });
    second.serverSend({ type: 'ball', ball: ball(3), replay: true });
    second.serverSend({ type: 'ball', ball: ball(4), replay: true });
    second.serverSend({ type: 'live', lastSeq: 4 });
    second.serverSend({ type: 'ball', ball: ball(5) });

    expect(result.current.status).toBe('live');
    expect(seqs(result)).toEqual([1, 2, 3, 4, 5]);
  });

  it('backs off exponentially with jitter, capped, and resets once live', () => {
    renderHook(() => useMatchSocket('demo', opts()));
    const delays = [];
    for (let i = 0; i < 5; i++) {
      const count = MockWebSocket.instances.length;
      MockWebSocket.last.serverClose(1006);
      let waited = 0;
      while (MockWebSocket.instances.length === count) {
        vi.advanceTimersByTime(250);
        waited += 250;
      }
      delays.push(waited);
    }
    // caps 1000, 2000, 4000, 8000, 8000 -> delays 750, 1500, 3000, 6000, 6000
    expect(delays).toEqual([750, 1500, 3000, 6000, 6000]);

    goLive(MockWebSocket.last);
    MockWebSocket.last.serverClose(1006);
    const before = MockWebSocket.instances.length;
    vi.advanceTimersByTime(750);
    expect(MockWebSocket.instances.length).toBe(before + 1);
  });

  it('keeps asking for the latest seq across several drops', () => {
    renderHook(() => useMatchSocket('demo', opts()));
    goLive(MockWebSocket.last, [ball(1)]);
    MockWebSocket.last.serverClose(1006);
    vi.advanceTimersByTime(750);
    MockWebSocket.last.serverSend({ type: 'ball', ball: ball(2), replay: true });
    MockWebSocket.last.serverClose(1006); // dropped again before going live
    vi.advanceTimersByTime(1500);
    expect(MockWebSocket.last.params.since).toBe('2');
  });

  it('does not reconnect after a permanent close (4404) and reports the error', () => {
    const { result } = renderHook(() => useMatchSocket('nope', opts()));
    MockWebSocket.last.serverSend({ type: 'error', code: 4404, message: 'Match not found' });
    MockWebSocket.last.serverClose(4404, 'Match not found');
    vi.advanceTimersByTime(60_000);
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(result.current.status).toBe('error');
    expect(result.current.error).toBe('Match not found');
  });

  it('closes the socket on unmount and never reconnects', () => {
    const { unmount } = renderHook(() => useMatchSocket('demo', opts()));
    const ws = MockWebSocket.last;
    unmount();
    expect(ws.closedByClient).toBe(true);
    ws.serverClose(1006); // a late close event after unmount
    vi.advanceTimersByTime(60_000);
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it('attaches commentary to its ball and applies cycle updates', () => {
    const { result } = renderHook(() => useMatchSocket('demo', opts()));
    goLive(MockWebSocket.last, [ball(1), ball(2)]);
    MockWebSocket.last.serverSend({
      type: 'commentary',
      seq: 1,
      commentary: { text: 'Pushed for one.', source: 'llm' },
    });
    MockWebSocket.last.serverSend({ type: 'cycle', match: { ...match, cycle: 2 } });
    expect(result.current.balls[0].commentary.text).toBe('Pushed for one.');
    expect(result.current.balls[1].commentary).toBeUndefined();
    expect(result.current.match.cycle).toBe(2);
  });

  it('passes every message to onMessage (for chat, leaderboard, …)', () => {
    const onMessage = vi.fn();
    renderHook(() => useMatchSocket('demo', opts({ onMessage })));
    MockWebSocket.last.serverSend({ type: 'chat', message: { text: 'hi' } });
    expect(onMessage).toHaveBeenCalledWith({ type: 'chat', message: { text: 'hi' } });
  });

  it('ignores malformed messages', () => {
    const { result } = renderHook(() => useMatchSocket('demo', opts()));
    MockWebSocket.last.onmessage({ data: 'not json' });
    expect(result.current.status).toBe('connecting');
  });

  it('uses the initialSince given once the match is known (not the first render value)', () => {
    const { rerender } = renderHook(
      ({ id, since }) => useMatchSocket(id, opts({ initialSince: since })),
      { initialProps: { id: null, since: 0 } },
    );
    expect(MockWebSocket.instances).toHaveLength(0);
    rerender({ id: 'demo', since: 40 });
    expect(MockWebSocket.last.params.since).toBe('40');
  });

  it('starts a fresh feed when switching match', () => {
    const { result, rerender } = renderHook(({ id }) => useMatchSocket(id, opts()), {
      initialProps: { id: 'demo' },
    });
    goLive(MockWebSocket.last, [ball(1), ball(2)]);
    const old = MockWebSocket.last;
    rerender({ id: 'other' });
    expect(old.closedByClient).toBe(true);
    expect(MockWebSocket.last.params).toEqual({ matchId: 'other', since: '0' });
    expect(result.current).toMatchObject({ status: 'connecting', balls: [], lastSeq: 0 });
  });

  it('does nothing without a matchId', () => {
    renderHook(() => useMatchSocket(null, opts()));
    expect(MockWebSocket.instances).toHaveLength(0);
  });
});

describe('backoffDelay', () => {
  it('stays between half the cap and the cap', () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const cap = Math.min(15_000, 500 * 2 ** attempt);
      expect(backoffDelay(attempt, { random: () => 0 })).toBe(cap / 2);
      expect(backoffDelay(attempt, { random: () => 0.999999 })).toBeCloseTo(cap, -1);
    }
  });
});

describe('useMatchSocket feed details', () => {
  describe('caughtUp', () => {
    it('is not set for the history loaded on the first connect', () => {
      const { result } = renderHook(() => useMatchSocket('demo', opts()));
      goLive(MockWebSocket.last, [ball(1), ball(2)]);
      expect(result.current.caughtUp).toBeNull();
    });

    it('counts the missed balls replayed after a drop', () => {
      const { result } = renderHook(() => useMatchSocket('demo', opts()));
      goLive(MockWebSocket.last, [ball(1)]);
      MockWebSocket.last.serverClose(1006);
      act(() => vi.advanceTimersByTime(1000));
      goLive(MockWebSocket.last, [ball(1), ball(2), ball(3), ball(4)]); // 1 is a duplicate
      expect(result.current.caughtUp).toMatchObject({ count: 3 });
    });

    it('is not set when nothing was missed during the drop', () => {
      const { result } = renderHook(() => useMatchSocket('demo', opts()));
      goLive(MockWebSocket.last, [ball(1)]);
      MockWebSocket.last.serverClose(1006);
      act(() => vi.advanceTimersByTime(1000));
      goLive(MockWebSocket.last, []);
      expect(result.current.status).toBe('live');
      expect(result.current.caughtUp).toBeNull();
    });
  });

  it('attaches commentary to the ball with the same seq', () => {
    const { result } = renderHook(() => useMatchSocket('demo', opts()));
    const ws = MockWebSocket.last;
    goLive(ws, [ball(1), ball(2), ball(3)]);
    ws.serverSend({ type: 'commentary', seq: 2, commentary: { text: 'Driven!', source: 'llm' } });
    ws.serverSend({ type: 'commentary', seq: 99, commentary: { text: 'Nope', source: 'llm' } });
    expect(result.current.balls.map((b) => b.commentary?.text ?? null)).toEqual([
      null,
      'Driven!',
      null,
    ]);
  });
});
