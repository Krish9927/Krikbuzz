import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { startDb, stopDb } from './helpers/db.js';
import { startWsServer } from './helpers/ws.js';
import { ensureMatch } from '../src/lib/matches.js';
import { createSimulator, disposeAllSimulators } from '../src/sim/simulator.js';
import { analyse, percentile, runLoadTest } from '../../scripts/loadtest.js';

describe('loadtest analyse()', () => {
  const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  it('passes when every client has every seq once, in order', () => {
    const r = analyse(
      [
        { id: 1, seqs: range(11, 20) },
        { id: 2, seqs: [9, 10, ...range(11, 22)] }, // outside the window: ignored
      ],
      { startSeq: 10, cutoff: 20 },
    );
    expect(r).toEqual({ ok: true, expected: 10, complete: 2, problems: [] });
  });

  it('reports gaps, duplicates and disorder per client', () => {
    const r = analyse(
      [
        { id: 1, seqs: [11, 12, 14, 15] },
        { id: 2, seqs: [11, 12, 12, 13, 14, 15] },
        { id: 3, seqs: [11, 13, 12, 14, 15] },
      ],
      { startSeq: 10, cutoff: 15 },
    );
    expect(r.ok).toBe(false);
    expect(r.complete).toBe(0);
    expect(r.problems).toEqual([
      'client 1: missing 1 ball(s): 13',
      'client 2: 1 duplicate ball(s)',
      'client 3: balls arrived out of order',
    ]);
  });

  it('fails when no ball was bowled', () => {
    expect(analyse([{ id: 1, seqs: [] }], { startSeq: 5, cutoff: 5 }).ok).toBe(false);
  });

  it('computes nearest-rank percentiles', () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
    expect(percentile([], 50)).toBeNaN();
  });
});

describe('loadtest against a real server', () => {
  let srv;
  beforeAll(async () => {
    await startDb();
    srv = await startWsServer({ heartbeatMs: 60_000 });
    await ensureMatch({ id: 'lt', title: 'Load', teams: ['A', 'B'], maxOvers: 20 });
    await createSimulator({ matchId: 'lt', intervalMs: 100, pauseMs: 200 }).start();
  });
  afterAll(async () => {
    await disposeAllSimulators();
    await srv.close();
    await stopDb();
  });

  it('every client gets every ball, and dropped clients catch up with since', async () => {
    const quiet = { log: () => {}, error: () => {} };
    const report = await runLoadTest({
      url: srv.url,
      matchId: 'lt',
      clients: 12,
      duration: 4,
      drop: 4,
      dropAt: 1,
      dropFor: 1.5,
      grace: 3,
      log: quiet,
    });

    expect(report.problems).toEqual([]);
    expect(report.errors).toEqual([]);
    expect(report.unexpectedCloses).toBe(0);
    expect(report.ok).toBe(true);
    expect(report.clientsComplete).toBe(12);
    expect(report.ballsExpectedPerClient).toBeGreaterThan(10);
    expect(report.latencyMs.samples).toBeGreaterThan(0);
    expect(report.latencyMs.p50).toBeLessThan(1000);
    expect(report.reconnect.clients).toBe(4);
    expect(report.reconnect.missedWhileAway).toBeGreaterThan(0);
    for (const n of report.reconnect.replayed) expect(n).toBeGreaterThan(0);
  }, 30_000);

  it('fails when the server drops connections, but still checks the clients caught up', async () => {
    const quiet = { log: () => {}, error: () => {} };
    const run = runLoadTest({
      url: srv.url,
      matchId: 'lt',
      clients: 5,
      duration: 3.5,
      drop: 0,
      grace: 3,
      log: quiet,
    });
    // Like a server restart: the server end of every connection goes away mid-test.
    setTimeout(() => {
      for (const ws of srv.hub.wss.clients) ws.terminate();
    }, 1000);
    const report = await run;

    expect(report.unexpectedCloses).toBe(5);
    expect(report.ok).toBe(false);
    expect(report.problems).toEqual([
      '5 connection(s) were closed by the server or network during the test.',
    ]);
    expect(report.clientsComplete).toBe(5); // reconnected with since: no ball lost
  }, 30_000);
});
