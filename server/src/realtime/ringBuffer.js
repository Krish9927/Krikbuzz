/**
 * The last `capacity` balls of one match, ascending by seq and contiguous.
 * since(seq) returns the balls after seq only when the buffer provably holds all of them.
 */
export function createRingBuffer(capacity = 300) {
  let items = [];

  return {
    push(ball) {
      const newest = items.at(-1)?.seq;
      if (newest !== undefined && ball.seq <= newest) return; // already have it
      if (newest !== undefined && ball.seq !== newest + 1) items = []; // gap: start over
      items.push(ball);
      if (items.length > capacity) items.shift();
    },
    /** Balls with seq > since, or null when older balls are missing from the buffer. */
    since(since) {
      if (items.length === 0 || items[0].seq > since + 1) return null;
      return items.filter((b) => b.seq > since);
    },
    /** Merges fields into a buffered ball (e.g. commentary that arrives after the ball). */
    patch(seq, fields) {
      const i = items.findIndex((b) => b.seq === seq);
      if (i !== -1) items[i] = { ...items[i], ...fields };
    },
    get size() {
      return items.length;
    },
  };
}
