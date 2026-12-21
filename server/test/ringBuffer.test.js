import { describe, it, expect } from 'vitest';
import { createRingBuffer } from '../src/realtime/ringBuffer.js';

const fill = (buf, from, to) => {
  for (let s = from; s <= to; s++) buf.push({ seq: s });
};
const seqs = (balls) => balls.map((b) => b.seq);

describe('ring buffer', () => {
  it('keeps only the last `capacity` balls', () => {
    const buf = createRingBuffer(300);
    fill(buf, 1, 350);
    expect(buf.size).toBe(300);
    expect(seqs(buf.since(340))).toEqual([341, 342, 343, 344, 345, 346, 347, 348, 349, 350]);
  });

  it('returns null when balls before the oldest are needed', () => {
    const buf = createRingBuffer(5);
    fill(buf, 1, 10); // holds 6..10
    expect(buf.since(4)).toBeNull();
    expect(seqs(buf.since(5))).toEqual([6, 7, 8, 9, 10]);
  });

  it('returns [] when since is at or beyond the newest', () => {
    const buf = createRingBuffer(5);
    fill(buf, 1, 3);
    expect(buf.since(3)).toEqual([]);
    expect(buf.since(99)).toEqual([]);
  });

  it('returns null when empty', () => {
    expect(createRingBuffer().since(0)).toBeNull();
  });

  it('ignores duplicates and restarts after a gap', () => {
    const buf = createRingBuffer(10);
    fill(buf, 1, 3);
    buf.push({ seq: 2 });
    expect(buf.size).toBe(3);
    buf.push({ seq: 7 });
    expect(buf.size).toBe(1);
    expect(buf.since(2)).toBeNull();
    expect(seqs(buf.since(6))).toEqual([7]);
  });
});
