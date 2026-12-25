import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { startWsServer, connect, ballsOf, seqsOf, isLive } from './helpers/ws.js';
import { ensureMatch, startNewCycle } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { getHub, setHub } from '../src/realtime/hub.js';
import { safeSend, CLOSE_CODES } from '../src/realtime/wsServer.js';
import { createSimulator, disposeAllSimulators } from '../src/sim/simulator.js';
import { User } from '../src/models/User.js';
import { signToken } from '../src/lib/auth.js';

const M = 'm';
let srv;
let clients = [];

const open = (query, options) => {
  const c = connect(srv.url, query, options);
  clients.push(c);
  return c;
};
const ingest = async (n, outcome = { runs: 1 }) => {
  for (let i = 0; i < n; i++) await ingestBall(M, outcome);
};
const untilSeq = (seq) => (msgs) => seqsOf(msgs).includes(seq);

/** Checks the stream has no duplicates, no gaps, and starts right after `since`. */
function expectContiguous(seqs, since) {
  expect(seqs.length).toBeGreaterThan(0);
  expect(seqs).toEqual(seqs.map((_, i) => since + 1 + i));
}

beforeAll(async () => {
  await startDb();
  srv = await startWsServer({ heartbeatMs: 60_000 });
});
afterAll(async () => {
  await srv.close();
  await stopDb();
});
beforeEach(async () => {
  await clearDb();
  await ensureMatch({ id: M, title: 'M', teams: ['A', 'B'], maxOvers: 20 });
});
afterEach(async () => {
  await disposeAllSimulators();
  for (const c of clients) c.close();
  clients = [];
});

describe('live feed', () => {
  it('(1) a client receives live balls with increasing seq', async () => {
    await ingest(3);
    const c = open({ matchId: M, since: 3 });
    await c.waitFor(isLive, 5000, 'live');
    expect(c.messages[0]).toMatchObject({ type: 'hello', matchId: M, since: 3 });
    expect(c.messages[0].match).toMatchObject({ id: M, lastSeq: 3 });

    await ingest(5);
    await c.waitFor(untilSeq(8));

    const balls = ballsOf(c.messages);
    expect(balls.map((m) => m.ball.seq)).toEqual([4, 5, 6, 7, 8]);
    for (const m of balls) {
      expect(m.seq).toBe(m.ball.seq);
      expect(m.replay).toBeUndefined();
      expect(typeof m.serverTs).toBe('number');
      expect(m.match).toMatchObject({ id: M, lastSeq: m.ball.seq });
    }
  });

  it('(2) since=N gets N+1.. in order before any live ball, with no dupes or gaps while the simulator runs', async () => {
    const sim = createSimulator({ matchId: M, seed: 'ws', intervalMs: 5 });
    for (let i = 0; i < 30; i++) await sim.step();
    await sim.start(); // keeps emitting during the whole connection

    const c = open({ matchId: M, since: 10 });
    await c.waitFor(isLive, 5000, 'live');
    const liveAt = c.messages.findIndex((m) => m.type === 'live');
    const target = c.messages[liveAt].lastSeq + 15;
    await c.waitFor(untilSeq(target), 10_000, `seq ${target}`);
    await sim.stop();

    const balls = ballsOf(c.messages);
    expectContiguous(
      balls.map((m) => m.ball.seq),
      10,
    );

    // Every replayed ball comes before every live one.
    const firstLive = balls.findIndex((m) => !m.replay);
    expect(firstLive).toBeGreaterThanOrEqual(20); // at least seqs 11..30 were history
    expect(balls.slice(firstLive).every((m) => !m.replay)).toBe(true);
    expect(c.messages[liveAt].source).toBe('db');
  });

  it('(2b) a second client catches up from the ring buffer while the simulator runs', async () => {
    const sim = createSimulator({ matchId: M, seed: 'ring', intervalMs: 5 });
    const first = open({ matchId: M, since: 0 });
    await first.waitFor(isLive, 5000, 'live');
    await sim.start();
    await first.waitFor((m) => seqsOf(m).length >= 20, 10_000, '20 balls');

    const since = seqsOf(first.messages)[5];
    const second = open({ matchId: M, since });
    await second.waitFor(isLive, 5000, 'live');
    const target = second.messages.find((m) => m.type === 'live').lastSeq + 10;
    await second.waitFor(untilSeq(target), 10_000, `seq ${target}`);
    await sim.stop();

    expect(second.messages.find((m) => m.type === 'live').source).toBe('buffer');
    expectContiguous(seqsOf(second.messages), since);
    const balls = ballsOf(second.messages);
    const firstLive = balls.findIndex((m) => !m.replay);
    expect(balls.slice(firstLive).every((m) => !m.replay)).toBe(true);
  });

  it('(3) 50 concurrent clients all receive each ball', async () => {
    const many = Array.from({ length: 50 }, () => open({ matchId: M, since: 0 }));
    await Promise.all(many.map((c) => c.waitFor(isLive, 10_000, 'live')));

    await ingest(10);
    await Promise.all(many.map((c) => c.waitFor(untilSeq(10), 10_000, 'seq 10')));

    for (const c of many) expect(seqsOf(c.messages)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // Serialize-once: every client got byte-identical live messages.
    const sample = JSON.stringify(ballsOf(many[0].messages));
    for (const c of many) expect(JSON.stringify(ballsOf(c.messages))).toBe(sample);
  });

  it('fills a gap when the hub skips balls', async () => {
    const c = open({ matchId: M, since: 0 });
    await c.waitFor(isLive, 5000, 'live');
    await ingest(1);
    await c.waitFor(untilSeq(1));

    const realHub = getHub();
    setHub({ publish() {}, subscribe: () => () => {} }); // balls 2 and 3 are never published
    try {
      await ingest(2);
    } finally {
      setHub(realHub);
    }
    await ingest(1); // seq 4 arrives: 2 and 3 must be fetched from the DB first
    await c.waitFor(untilSeq(4));
    expect(seqsOf(c.messages)).toEqual([1, 2, 3, 4]);
  });

  it('puts seq at the top level of replayed balls too', async () => {
    await ingest(3);
    const c = open({ matchId: M, since: 0 });
    await c.waitFor(isLive, 5000, 'live');
    expect(ballsOf(c.messages).map((m) => [m.replay, m.seq])).toEqual([
      [true, 1],
      [true, 2],
      [true, 3],
    ]);
  });

  it('replays nothing and goes live when since is at the latest seq', async () => {
    await ingest(4);
    const c = open({ matchId: M, since: 4 });
    await c.waitFor(isLive);
    expect(ballsOf(c.messages)).toEqual([]);
    expect(c.messages.find((m) => m.type === 'live')).toMatchObject({ lastSeq: 4 });
  });

  it('clamps a since beyond the latest seq, so live balls still arrive', async () => {
    await ingest(2);
    const c = open({ matchId: M, since: 999 });
    await c.waitFor(isLive);
    expect(c.messages[0]).toMatchObject({ type: 'hello', since: 2 });
    await ingest(2);
    await c.waitFor(untilSeq(4));
    expect(seqsOf(c.messages)).toEqual([3, 4]);
  });

  it('treats a missing or invalid since as 0', async () => {
    await ingest(3);
    const c = open({ matchId: M, since: 'abc' });
    await c.waitFor(isLive);
    expect(seqsOf(c.messages)).toEqual([1, 2, 3]);
  });

  it('forwards cycle messages', async () => {
    const c = open({ matchId: M, since: 0 });
    await c.waitFor(isLive);
    await startNewCycle(M);
    await c.waitFor((m) => m.some((x) => x.type === 'cycle'));
    expect(c.messages.find((x) => x.type === 'cycle').match).toMatchObject({ id: M, cycle: 2 });
  });

  it('removes the room when the last client leaves', async () => {
    const c = open({ matchId: M, since: 0 });
    await c.waitFor(isLive);
    expect(srv.hub.rooms.has(M)).toBe(true);
    c.close();
    await c.waitClose();
    await vi.waitFor(() => expect(srv.hub.rooms.has(M)).toBe(false));
  });
});

describe('connection checks', () => {
  it('closes with 4404 for an unknown match', async () => {
    const c = open({ matchId: 'nope' });
    expect((await c.waitClose()).code).toBe(CLOSE_CODES.NOT_FOUND);
    expect(c.messages[0]).toMatchObject({ type: 'error', code: 4404 });
  });

  it('closes with 4400 without a matchId', async () => {
    expect((await open({}).waitClose()).code).toBe(CLOSE_CODES.BAD_REQUEST);
  });

  it('closes with 4401 for an invalid token', async () => {
    expect((await open({ matchId: M, token: 'bad' }).waitClose()).code).toBe(
      CLOSE_CODES.UNAUTHORIZED,
    );
  });

  it('accepts a valid token', async () => {
    const user = await User.create({ email: 'f@x.com', passwordHash: 'x' });
    const c = open({ matchId: M, token: signToken(user) });
    await c.waitFor(isLive);
    expect(c.closed).toBeNull();
  });

  it('refuses upgrades on other paths', async () => {
    const c = connect(`${srv.base}/other`, { matchId: M });
    clients.push(c);
    expect((await c.waitClose()).code).toBe(1006);
  });
});

describe('heartbeat', () => {
  it('terminates clients that stop answering pings and keeps the others', async () => {
    const fast = await startWsServer({ heartbeatMs: 50 });
    try {
      const silent = connect(fast.url, { matchId: M }, { autoPong: false });
      const healthy = connect(fast.url, { matchId: M });
      clients.push(silent, healthy);
      await healthy.waitFor(isLive);

      expect((await silent.waitClose(2000)).code).toBe(1006);
      await new Promise((r) => setTimeout(r, 200));
      expect(healthy.closed).toBeNull();
    } finally {
      await fast.close();
    }
  });
});

describe('safeSend', () => {
  const fakeWs = (bufferedAmount) => ({
    readyState: 1,
    bufferedAmount,
    send: vi.fn(),
    terminate: vi.fn(),
  });

  it('sends while the client keeps up', () => {
    const ws = fakeWs(10);
    expect(safeSend(ws, 'x', 1000)).toBe(true);
    expect(ws.send).toHaveBeenCalledWith('x');
  });

  it('terminates a client whose bufferedAmount is over the limit', () => {
    const ws = fakeWs(5000);
    expect(safeSend(ws, 'x', 1000)).toBe(false);
    expect(ws.send).not.toHaveBeenCalled();
    expect(ws.terminate).toHaveBeenCalled();
  });

  it('skips closed sockets', () => {
    const ws = { ...fakeWs(0), readyState: 3 };
    expect(safeSend(ws, 'x', 1000)).toBe(false);
    expect(ws.send).not.toHaveBeenCalled();
  });
});

describe('origin check', () => {
  it('refuses browser upgrades from unlisted origins, allows listed ones and no-Origin clients', async () => {
    const { originMatcher } = await import('../src/middleware/cors.js');
    const { default: WebSocket } = await import('ws');
    const guarded = await startWsServer({
      heartbeatMs: 60_000,
      isOriginAllowed: originMatcher('https://krikbuzz.vercel.app'),
    });
    const attempt = (origin) =>
      new Promise((resolve) => {
        const ws = new WebSocket(`${guarded.url}?matchId=${M}&since=0`, origin ? { origin } : {});
        ws.on('unexpected-response', (req, res) => resolve(res.statusCode));
        ws.on('message', () => {
          ws.close();
          resolve('open');
        });
        ws.on('error', () => {});
      });
    try {
      expect(await attempt('https://evil.example')).toBe(403);
      expect(await attempt('https://krikbuzz.vercel.app')).toBe('open');
      expect(await attempt(null)).toBe('open');
    } finally {
      await guarded.close();
    }
  });
});
