import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { ensureMatch } from '../src/lib/matches.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { createSimulator, disposeAllSimulators } from '../src/sim/simulator.js';
import { createRng, seedFrom } from '../src/sim/rng.js';
import { pickOutcome, OUTCOMES } from '../src/sim/outcomes.js';

const make = (id, maxOvers = 2) =>
  ensureMatch({ id, title: `${id} match`, teams: ['Alpha', 'Beta'], maxOvers });

/** The parts of a ball that come from the RNG (not seq or timestamps). */
const shape = (b) => ({ label: b.label, runs: b.runs, extra: b.extra, wicket: b.wicket });

async function steps(sim, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(await sim.step());
  return out;
}

const ballsOf = async (matchId) => Ball.find({ matchId }).sort({ seq: 1 }).lean();

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);
afterEach(disposeAllSimulators);

describe('rng and outcomes', () => {
  it('the same seed gives the same sequence', () => {
    const a = createRng(seedFrom('x'));
    const b = createRng(seedFrom('x'));
    const c = createRng(seedFrom('y'));
    const seqA = Array.from({ length: 5 }, () => a.next());
    expect(Array.from({ length: 5 }, () => b.next())).toEqual(seqA);
    expect(Array.from({ length: 5 }, () => c.next())).not.toEqual(seqA);
    expect(seqA.every((n) => n >= 0 && n < 1)).toBe(true);
  });

  it('continues exactly from a saved state', () => {
    const a = createRng(123);
    a.next();
    const resumed = createRng(a.state);
    expect(resumed.next()).toBe(a.next());
  });

  it('picks every outcome at the edges of its weight band', () => {
    expect(pickOutcome(0)).toEqual(OUTCOMES[0].outcome);
    expect(pickOutcome(0.999999)).toEqual(OUTCOMES.at(-1).outcome);
    expect(OUTCOMES.reduce((s, o) => s + o.weight, 0)).toBe(100);
  });
});

describe('simulator', () => {
  it('is deterministic with a seed', async () => {
    await make('a');
    await make('b');
    await make('c');
    await steps(createSimulator({ matchId: 'a', seed: 'fixed' }), 40);
    await steps(createSimulator({ matchId: 'b', seed: 'fixed' }), 40);
    await steps(createSimulator({ matchId: 'c', seed: 'other' }), 40);

    const a = (await ballsOf('a')).map(shape);
    expect((await ballsOf('b')).map(shape)).toEqual(a);
    expect((await ballsOf('c')).map(shape)).not.toEqual(a);
  });

  it('seq is strictly increasing across a full match and into the next cycle', async () => {
    await make('full', 2);
    const sim = createSimulator({ matchId: 'full', seed: 's', pauseMs: 0 });

    let cycles = 0;
    let after = 0;
    for (let i = 0; i < 500 && after < 5; i++) {
      const r = await sim.step();
      if (r.type === 'cycle') cycles++;
      else if (cycles === 1) after++;
    }
    expect(cycles).toBe(1);

    const balls = await ballsOf('full');
    const seqs = balls.map((b) => b.seq);
    expect(seqs).toEqual(seqs.map((_, i) => i + 1)); // 1..N, no gaps, strictly increasing
    expect(balls.at(-1).cycle).toBe(2);
    const firstOfCycle2 = balls.find((b) => b.cycle === 2);
    expect(firstOfCycle2.seq).toBe(balls.filter((b) => b.cycle === 1).length + 1);
    expect((await Match.findById('full')).lastSeq).toBe(balls.length);

    // Both innings were played in cycle 1, and each ended by overs or all out.
    const cycle1 = balls.filter((b) => b.cycle === 1);
    expect(new Set(cycle1.map((b) => b.innings))).toEqual(new Set([1, 2]));
    const inn1Last = cycle1.filter((b) => b.innings === 1).at(-1);
    expect(inn1Last.scoreAfter.overs === '2.0' || inn1Last.scoreAfter.wickets === 10).toBe(true);
  });

  it('pauses after the match ends, then starts a new cycle', async () => {
    await make('p', 1);
    const sim = createSimulator({ matchId: 'p', seed: 's', pauseMs: 60_000 });
    let r;
    for (let i = 0; i < 100; i++) {
      r = await sim.step();
      if (r.type === 'paused') break;
    }
    expect(r.type).toBe('paused');
    expect(r.remainingMs).toBeGreaterThan(50_000);
    expect((await Match.findById('p')).status).toBe('completed');

    // Pretend the 10 s pause is over.
    await Match.updateOne({ _id: 'p' }, { completedAt: new Date(Date.now() - 61_000) });
    expect((await sim.step()).type).toBe('cycle');
    expect((await Match.findById('p')).toObject()).toMatchObject({ status: 'live', cycle: 2 });
  });

  it('resumes from persisted state after a restart', async () => {
    await make('straight');
    await make('restarted');
    await steps(createSimulator({ matchId: 'straight', seed: 'r' }), 30);

    const before = createSimulator({ matchId: 'restarted', seed: 'r' });
    await steps(before, 12);
    await before.dispose();
    // "Restart": a new simulator instance that only knows the match id.
    await steps(createSimulator({ matchId: 'restarted', seed: 'ignored-after-restart' }), 18);

    const straight = (await ballsOf('straight')).map(shape);
    const restarted = await ballsOf('restarted');
    expect(restarted.map(shape)).toEqual(straight);
    expect(restarted.map((b) => b.seq)).toEqual(restarted.map((_, i) => i + 1));
  });

  it('start runs on a timer and stop halts it; the running flag is persisted', async () => {
    await make('t');
    const sim = createSimulator({ matchId: 't', intervalMs: 20 });
    await sim.start();
    await new Promise((r) => setTimeout(r, 300));
    await sim.stop();
    const count = await Ball.countDocuments({ matchId: 't' });
    expect(count).toBeGreaterThanOrEqual(3);

    await new Promise((r) => setTimeout(r, 100));
    expect(await Ball.countDocuments({ matchId: 't' })).toBe(count);
    expect((await Match.findById('t')).simulator.running).toBe(false);

    // After a restart, a stopped simulator stays stopped.
    const again = createSimulator({ matchId: 't', intervalMs: 20 });
    expect((await again.resume()).running).toBe(false);
  });

  it('reset starts a new cycle and keeps seq counting', async () => {
    await make('r');
    const sim = createSimulator({ matchId: 'r', seed: 's' });
    await steps(sim, 5);
    await sim.reset();
    const [r] = await steps(sim, 1);
    expect(r.ball).toMatchObject({ seq: 6, cycle: 2, label: expect.stringMatching(/^0\./) });
  });

  it('setSpeed is persisted and used after a restart', async () => {
    await make('s');
    await createSimulator({ matchId: 's', intervalMs: 2000 }).setSpeed(500);
    const again = createSimulator({ matchId: 's', intervalMs: 2000 });
    await again.resume();
    expect(again.status()).toMatchObject({ running: true, intervalMs: 500 });
  });
});

describe('OVERS_PER_INNINGS', () => {
  it('parses 1 to 50, anything else is the default 20', async () => {
    const { oversPerInnings } = await import('../src/config.js');
    expect(oversPerInnings('5')).toBe(5);
    expect(oversPerInnings('50')).toBe(50);
    for (const raw of [undefined, '', '0', '51', '2.5', 'ten', '-3']) {
      expect(oversPerInnings(raw)).toBe(20);
    }
  });

  it('creates the demo match with it, and changes an existing match from its next cycle', async () => {
    const { bootDemo, DEMO_MATCH } = await import('../src/sim/demo.js');
    await bootDemo({ intervalMs: 1000, seed: 'x', autostart: false, maxOvers: 5 });
    let demo = await Match.findById(DEMO_MATCH.id).lean();
    expect(demo.maxOvers).toBe(5);
    expect(demo.innings[0].state.maxOvers).toBe(5);
    await disposeAllSimulators();

    // A restart with another value leaves the live cycle alone...
    const sim = await bootDemo({ intervalMs: 1000, seed: 'x', autostart: false, maxOvers: 2 });
    demo = await Match.findById(DEMO_MATCH.id).lean();
    expect(demo.maxOvers).toBe(5);
    // ...and the next cycle uses it.
    await sim.reset();
    demo = await Match.findById(DEMO_MATCH.id).lean();
    expect(demo).toMatchObject({ cycle: 2, maxOvers: 2 });
    expect(demo.innings[0].state.maxOvers).toBe(2);
  });
});
