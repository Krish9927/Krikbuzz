import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { startDb, stopDb } from './helpers/db.js';
import {
  CLIP_GAP_MS,
  CLIP_MS,
  FAST_GAP_MS,
  TOSS_CLIP_MS,
  RAIN_MS,
  deliveryClip,
  pickDismissal,
  playTime,
  rainOver,
  scenesFor,
} from '../src/lib/clips.js';
import { ensureMatch, KITS } from '../src/lib/matches.js';
import { rollConditions } from '../src/sim/conditions.js';
import { nextStats } from '../src/sim/model.js';
import { createSimulator, disposeAllSimulators } from '../src/sim/simulator.js';
import { getHub } from '../src/realtime/hub.js';
import { Ball } from '../src/models/Ball.js';

/** Length of an mp4 in ms, from its mvhd box. */
function videoMs(name) {
  const b = readFileSync(new URL(`../../client/public/clips/${name}.mp4`, import.meta.url));
  const at = b.indexOf('mvhd') + 4;
  const v1 = b[at] === 1;
  const scale = b.readUInt32BE(at + (v1 ? 20 : 12));
  const length = v1 ? Number(b.readBigUInt64BE(at + 24)) : b.readUInt32BE(at + 16);
  return (length / scale) * 1000;
}

const ball = (extra = {}) => ({
  cycle: 1,
  innings: 1,
  seq: 1,
  over: 0,
  ballInOver: 1,
  isLegal: true,
  extra: null,
  runs: 0,
  wicket: false,
  events: [],
  ...extra,
});
const match = {
  _id: 'm',
  cycle: 1,
  teams: ['A', 'B'],
  maxOvers: 20,
  status: 'live',
  conditions: { weather: 'sunny' },
};
const types = (b, state = {}, m = {}) =>
  scenesFor({ ball: ball(b), state, match: { ...match, ...m } }).map((s) => s.type);

describe('clips', () => {
  it.each(Object.keys(CLIP_MS))('%s: the length matches the video file', (type) => {
    for (const kit of KITS) {
      expect(Math.abs(videoMs(`${kit}/${type}`) - CLIP_MS[type])).toBeLessThan(2);
    }
  });

  it.each(KITS)('toss-%s: the length matches the video file', (kit) => {
    expect(Math.abs(videoMs(`toss-${kit}`) - TOSS_CLIP_MS)).toBeLessThan(2);
  });

  it('shows the shirts of the side that bats', () => {
    const kits = { A: 'yellow', B: 'red' };
    const kitIn = (innings) =>
      scenesFor({ ball: ball({ innings }), state: {}, match: { ...match, kits } })[0].kit;
    expect(kitIn(1)).toBe('yellow');
    expect(kitIn(2)).toBe('red');
  });

  it('picks the clip of the event that happened', () => {
    const clips = [0, 1, 2, 3, 4, 5, 6].map((runs) => deliveryClip(ball({ runs })));
    expect(clips).toEqual(['dot', 'one', 'two', 'three', 'four', 'five', 'six']);
    for (const extra of ['wide', 'noball', 'bye', 'legbye']) {
      expect(deliveryClip(ball({ extra, runs: 4 }))).toBe(extra);
    }
    const out = (dismissal, events = ['wicket']) =>
      deliveryClip(ball({ wicket: true, dismissal, events }));
    expect(out('bowled')).toBe('wicket');
    for (const d of ['caught', 'lbw', 'runout', 'stumped']) expect(out(d)).toBe(d);
    expect(out('caught', ['wicket', 'hattrick'])).toBe('hattrick');
  });

  it('adds the break after the ball: innings, drinks, rain or the winners', () => {
    const last = { ballInOver: 6 };
    const done = { complete: true, target: 100 };
    const over = { status: 'completed' };
    expect(types(last)).toEqual(['dot']);
    expect(types({ ...last, over: 5 })).toEqual(['dot', 'drinks']); // after over 6
    expect(types({ ...last, over: 15 })).toEqual(['dot', 'drinks']); // and over 16
    expect(types({ ...last, over: 9 })).toEqual(['dot']);
    expect(types({ over: 5 })).toEqual(['dot']); // only once the over is finished
    expect(types({ ...last, over: 5, extra: 'wide', isLegal: false })).toEqual(['wide']);
    expect(types(last, { complete: true, target: null })).toEqual(['dot', 'inningsbreak']);
    expect(types({ runs: 4 }, { ...done, runs: 102 }, over)).toEqual(['four', 'batwin']);
    expect(types(last, { ...done, runs: 80 }, over)).toEqual(['dot', 'bowlwin']);
    expect(types(last, { ...done, runs: 99 }, over)).toEqual(['dot']); // tied
  });

  it('has a timed break after every other over', () => {
    const at = (over, extra = {}) =>
      scenesFor({
        ball: ball({ ballInOver: 6, over, ...extra }),
        state: {},
        match,
        overBreakMs: 5000,
      });
    expect(at(0)[1]).toEqual({ type: 'overbreak', ms: 5000, kit: 'red' });
    expect(at(5)[1].type).toBe('drinks'); // one break, not two
    expect(at(0, { ballInOver: 3 })).toHaveLength(1);
  });

  it('one match in four is stopped by rain, once, for 10 seconds', () => {
    const rains = (cycle) => {
      const out = [];
      for (const innings of [1, 2]) {
        for (let over = 0; over < 20; over++) {
          const b = ball({ cycle, innings, over, ballInOver: 6 });
          const scenes = scenesFor({ ball: b, state: {}, match: { ...match, cycle } });
          out.push(...scenes.filter((s) => s.type === 'rain'));
        }
      }
      return out;
    };
    const perMatch = Array.from({ length: 40 }, (_, i) => rains(i + 1));
    expect(perMatch.map((r) => r.length)).toEqual(
      perMatch.map((_, i) => ((i + 1) % 4 === 0 ? 1 : 0)),
    );
    expect(perMatch[3]).toEqual([{ type: 'rain', ms: RAIN_MS, loop: true, kit: 'red' }]);
    expect(RAIN_MS).toBe(10_000);
    expect(rainOver({ ...match, cycle: 3 })).toBeNull();
    expect(rollConditions('m', 4).weather).toBe('overcast');
  });

  it('dismissals are repeatable, varied, and stumpings need a spinner', () => {
    const all = (bowlType) =>
      Array.from({ length: 500 }, (_, seq) => pickDismissal({ cycle: 1, seq, bowlType }));
    expect(all('spin')).toEqual(all('spin'));
    expect(new Set(all('spin'))).toEqual(new Set(['caught', 'bowled', 'lbw', 'runout', 'stumped']));
    expect(all('fast')).not.toContain('stumped');
  });

  it('a run-out is not the bowler’s wicket', () => {
    const who = { batter: 'A', bowler: 'B' };
    const w = (dismissal) => ({ ...ball({ wicket: true, dismissal }), batterRuns: 0 });
    const one = nextStats(null, w('caught'), who);
    expect(one.bowlers.B).toMatchObject({ wickets: 1, streak: 1 });
    expect(nextStats(one, w('runout'), who).bowlers.B).toMatchObject({ wickets: 1, streak: 0 });
  });
});

describe('simulator pacing', () => {
  beforeAll(startDb);
  afterAll(stopDb);
  afterEach(disposeAllSimulators);

  it('bowls the next ball only after the clips of the last one', async () => {
    await ensureMatch({ id: 'pace', title: 'Pace', teams: ['A', 'B'], maxOvers: 2 });
    const sim = createSimulator({ matchId: 'pace', intervalMs: 20, paceByClips: true });
    await sim.start();
    await expect.poll(() => Ball.countDocuments({ matchId: 'pace' })).toBe(1);
    const first = await Ball.findOne({ matchId: 'pace' }).lean();
    await sim.setSpeed(100); // a speed change must not cut the clip short either
    await expect
      .poll(() => Ball.countDocuments({ matchId: 'pace' }), { timeout: 8000, interval: 50 })
      .toBe(2);
    const second = await Ball.findOne({ matchId: 'pace', seq: 2 }).lean();
    const waited = second.createdAt - first.createdAt;
    const needed = playTime([{ ms: CLIP_MS[deliveryClip(first)] }]);
    expect(needed).toBe(CLIP_MS[deliveryClip(first)] + CLIP_GAP_MS);
    expect(waited).toBeGreaterThanOrEqual(needed - 100);
    expect(waited).toBeLessThan(needed + 1500);
  });

  it('with BALL_GAP_MS never stops: not for an over, an innings or a new match', async () => {
    await ensureMatch({ id: 'fast', title: 'A vs B', teams: ['A', 'B'], maxOvers: 1 });
    const at = [];
    const events = [];
    const unsubscribe = getHub().subscribe('fast', (json) => {
      const msg = JSON.parse(json);
      events.push(msg);
      if (msg.type === 'ball') at.push(Date.now());
    });
    const gapMs = 300;
    const sim = createSimulator({
      matchId: 'fast',
      intervalMs: 20,
      ballGapMs: gapMs,
      tossMs: 15_000,
      overBreakMs: 5000,
      pauseMs: 5000,
      paceByClips: true,
    });
    await sim.start();
    const third = () => events.some((e) => e.type === 'ball' && e.ball.cycle === 3);
    await expect.poll(third, { timeout: 14_000, interval: 50 }).toBe(true);
    await sim.stop();
    unsubscribe();

    const gaps = at.slice(1).map((t, i) => t - at[i]);
    expect(Math.max(...gaps)).toBeLessThan(gapMs * 2);
    expect([...gaps].sort((a, b) => a - b)[gaps.length >> 1]).toBeGreaterThan(gapMs - 50);

    const balls = events.filter((e) => e.type === 'ball');
    expect(balls.map((e) => e.seq)).toEqual(balls.map((_, i) => i + 1));
    for (const { scenes } of balls) {
      expect(scenes).toHaveLength(1);
      expect(scenes[0].ms).toBe(gapMs - FAST_GAP_MS);
      expect(scenes[0].rate).toBeCloseTo(CLIP_MS[scenes[0].type] / scenes[0].ms);
    }
    expect(balls.some((e) => e.overlay?.type === 'inningsbreak')).toBe(true);
    const cycle = events.find((e) => e.type === 'cycle' && e.match.cycle === 2);
    expect(cycle.match.toss.status).toBe('done');
    expect(cycle.overlay).toMatchObject({
      type: 'toss',
      kit: cycle.match.kits[cycle.match.toss.winner],
    });
    expect(cycle.overlay.text).toContain('won the toss');
  });
});
