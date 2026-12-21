import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useThrottledValue } from './useThrottledValue.js';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useThrottledValue', () => {
  it('passes the first change through, then at most one change per window, ending on the latest', () => {
    const { result, rerender } = renderHook(({ v }) => useThrottledValue(v, 1000), {
      initialProps: { v: 'a' },
    });
    expect(result.current).toBe('a');

    rerender({ v: 'b' });
    act(() => vi.advanceTimersByTime(0));
    expect(result.current).toBe('b'); // first change: no wait

    rerender({ v: 'c' });
    rerender({ v: 'd' });
    act(() => vi.advanceTimersByTime(500));
    expect(result.current).toBe('b'); // still inside the window

    act(() => vi.advanceTimersByTime(500));
    expect(result.current).toBe('d'); // trailing value, 'c' skipped
  });
});
