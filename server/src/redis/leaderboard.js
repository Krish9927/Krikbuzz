import { evalScript } from './connection.js';

/**
 * Leaderboard totals in Redis, per match cycle:
 *   <prefix>lb:<matchId>:<cycle>        sorted set, member userId, score points * 1e6 + exact
 *                                       (so points rank first, exact hits break ties)
 *   <prefix>lb:<matchId>:<cycle>:n      hash userId -> number of scored predictions
 *   <prefix>lb:<matchId>:<cycle>:built  present once the set was rebuilt from MongoDB
 *
 * MongoDB stays the source of truth. The simulator leader rebuilds the set from it when it takes
 * over a match or starts a new cycle, and is the only writer afterwards (it is the only instance
 * that scores overs), so increments never race a rebuild. Until a cycle is built, reads fall back
 * to MongoDB. The retention cleanup deletes the keys of the cycles it removes.
 */
const SCALE = 1_000_000;

/** WITHSCORES replies are [[member, score], ...] over RESP3 and [member, score, ...] over RESP2. */
const pairs = (reply) => {
  if (reply.length === 0 || Array.isArray(reply[0])) return reply;
  const out = [];
  for (let i = 0; i < reply.length; i += 2) out.push([reply[i], reply[i + 1]]);
  return out;
};

// Increment only once the set has been built; before that the rebuild will count it.
const ADD = `
if redis.call('EXISTS', KEYS[3]) == 0 then return 0 end
redis.call('ZINCRBY', KEYS[1], ARGV[2], ARGV[1])
redis.call('HINCRBY', KEYS[2], ARGV[1], 1)
return 1
`;

export function createRedisLeaderboard({ client, prefix = '' }) {
  const keys = (matchId, cycle) => {
    const base = `${prefix}lb:${matchId}:${cycle}`;
    return { set: base, counts: `${base}:n`, built: `${base}:built` };
  };

  return {
    /** Adds one scored prediction. Returns false (and changes nothing) if not built yet. */
    async add(matchId, cycle, userId, points, exact) {
      const k = keys(matchId, cycle);
      const score = points * SCALE + (exact ? 1 : 0);
      return (await evalScript(client, ADD, [k.set, k.counts, k.built], [userId, score])) === 1;
    },

    /** Replaces the match's totals with `rows` ({ userId, points, exact, predictions }). */
    async rebuild(matchId, cycle, rows) {
      const k = keys(matchId, cycle);
      const tx = client.multi().del([k.set, k.counts]);
      for (const r of rows) {
        tx.zAdd(k.set, { score: r.points * SCALE + r.exact, value: r.userId });
        tx.hSet(k.counts, r.userId, String(r.predictions));
      }
      tx.set(k.built, '1');
      await tx.exec();
    },

    /** Top `limit` as { userId, points, exact, predictions }, or null when not built. */
    async top(matchId, cycle, limit) {
      const k = keys(matchId, cycle);
      if (!(await client.exists(k.built))) return null;
      const flat = await client.sendCommand([
        'ZRANGE',
        k.set,
        '+inf',
        '-inf',
        'BYSCORE',
        'REV',
        'LIMIT',
        '0',
        String(limit),
        'WITHSCORES',
      ]);
      const rows = pairs(flat).map(([userId, raw]) => {
        const score = Number(raw);
        return { userId: String(userId), points: Math.floor(score / SCALE), exact: score % SCALE };
      });
      if (rows.length === 0) return rows;
      const counts = await client.hmGet(
        k.counts,
        rows.map((r) => r.userId),
      );
      return rows.map((r, i) => ({ ...r, predictions: Number(counts[i] ?? 0) }));
    },

    /** Deletes one cycle's keys. Returns how many keys existed. */
    async clear(matchId, cycle) {
      const k = keys(matchId, cycle);
      return client.del([k.set, k.counts, k.built]);
    },

    /** Deletes the all-cycles keys used before the board was per cycle (lb:<matchId>...). */
    async clearLegacy(matchId) {
      const base = `${prefix}lb:${matchId}`;
      return client.del([base, `${base}:n`, `${base}:built`]);
    },
  };
}
