import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { ensureMatch, startNewCycle, DEMO_MATCH } from '../src/lib/matches.js';
import { Match } from '../src/models/Match.js';
import { Ball } from '../src/models/Ball.js';
import { applyBall, createInnings } from '../src/lib/scoring.js';
import { nextLineup, initialLineup } from '../src/lib/players.js';
import { createSimulator, disposeAllSimulators, endsOver } from '../src/sim/simulator.js';
import { rollConditions, describeConditions, PITCHES, WEATHER } from '../src/sim/conditions.js';
import { DEMO_PROFILES } from '../src/sim/profiles.js';
import {
  ballContext,
  batterForm,
  bowlerForm,
  chances,
  matchupFactors,
  nextStats,
  phaseOf,
  upcomingBowler,
} from '../src/sim/model.js';

const [HAWKS, FALCONS] = DEMO_MATCH.teams;

/** A demo-like match in memory (no database), first innings, with the given conditions. */
function memoryMatch({ maxOvers = 20, conditions = { weather: 'sunny', pitch: 'balanced' } } = {}) {
  return {
    _id: 'mem',
    teams: DEMO_MATCH.teams,
    squads: DEMO_MATCH.squads,
    profiles: DEMO_PROFILES,
    conditions,
    maxOvers,
    currentInnings: 0,
    innings: [
      {
        battingTeam: HAWKS,
        bowlingTeam: FALCONS,
        state: createInnings({ maxOvers }),
        lineup: null,
        stats: null,
      },
    ],
  };
}

/** Plays a whole innings of dot balls in memory; returns the bowler of each over. */
function bowlersOfInnings(match) {
  const innings = match.innings[0];
  const byOver = [];
  while (!innings.state.complete) {
    const bowler = upcomingBowler(match, innings);
    const batter = match.squads[HAWKS][(innings.lineup ?? initialLineup()).striker];
    const { state, ball } = applyBall(innings.state, { runs: 0 });
    byOver[ball.over] = bowler;
    innings.lineup = {
      ...nextLineup(innings.lineup ?? initialLineup(), ball, { overComplete: endsOver(ball) }),
      bowler,
      bowlerOver: ball.over,
    };
    innings.stats = nextStats(innings.stats, ball, { batter, bowler });
    innings.state = state;
  }
  return byOver;
}

describe('phases and form', () => {
  it('splits a T20 into powerplay, middle and death overs', () => {
    const phases = Array.from({ length: 20 }, (_, o) => phaseOf(o, 20));
    expect(phases.slice(0, 6).every((p) => p === 'powerplay')).toBe(true);
    expect(phases.slice(6, 16).every((p) => p === 'middle')).toBe(true);
    expect(phases.slice(16).every((p) => p === 'death')).toBe(true);
  });

  it('tells a new batter from a set one, and a bowler on a roll', () => {
    expect(batterForm({ balls: 3, runs: 2 }).settled).toBe('new');
    expect(batterForm({ balls: 12, runs: 10 }).settled).toBe('settling');
    expect(batterForm({ balls: 25, runs: 45 })).toMatchObject({ settled: 'set', hot: true });
    expect(bowlerForm({ balls: 10, runs: 8, wickets: 2 }).spell).toBe('on a roll');
    expect(bowlerForm({ balls: 18, runs: 40, wickets: 0 }).spell).toBe('expensive');
  });

  it('keeps batting and bowling figures, not blaming the bowler for byes', () => {
    const balls = [
      { batterRuns: 4, runs: 4, extra: null, isLegal: true, wicket: false },
      { batterRuns: 0, runs: 1, extra: 'wide', isLegal: false, wicket: false },
      { batterRuns: 0, runs: 2, extra: 'bye', isLegal: true, wicket: false },
      { batterRuns: 0, runs: 0, extra: null, isLegal: true, wicket: true },
    ];
    const stats = balls.reduce((s, b) => nextStats(s, b, { batter: 'x', bowler: 'y' }), null);
    expect(stats.batters.x).toEqual({ runs: 4, balls: 3, fours: 1, sixes: 0, out: true });
    expect(stats.bowlers.y).toEqual({ balls: 3, runs: 5, wickets: 1, streak: 1 });
  });
});

describe("captain's bowling choices", () => {
  const combos = Object.keys(PITCHES).flatMap((pitch) =>
    Object.keys(WEATHER).map((weather) => ({ pitch, weather })),
  );

  it.each([20, 10, 7, 5, 1])(
    'never bowls anyone twice in a row or past the quota (%i overs)',
    (maxOvers) => {
      for (const conditions of combos) {
        const byOver = bowlersOfInnings(memoryMatch({ maxOvers, conditions }));
        expect(byOver).toHaveLength(maxOvers);
        for (let i = 1; i < byOver.length; i++) expect(byOver[i]).not.toBe(byOver[i - 1]);
        const counts = {};
        for (const b of byOver) counts[b] = (counts[b] ?? 0) + 1;
        expect(Math.max(...Object.values(counts))).toBeLessThanOrEqual(Math.ceil(maxOvers / 5));
        expect(byOver.every((b) => DEMO_MATCH.squads[FALCONS].slice(-5).includes(b))).toBe(true);
      }
    },
  );

  it('saves the death specialists for the end and uses spin in the middle on a dry pitch', () => {
    const byOver = bowlersOfInnings(
      memoryMatch({ conditions: { weather: 'sunny', pitch: 'dry' } }),
    );
    const players = DEMO_PROFILES[FALCONS].players;
    const death = byOver.slice(16).filter((b) => players[b].death).length;
    expect(death).toBeGreaterThanOrEqual(3);
    const middleSpin = byOver.slice(6, 16).filter((b) => players[b].bowlType === 'spin').length;
    expect(middleSpin).toBeGreaterThanOrEqual(5);
    expect(players[byOver[0]].bowlType).not.toBe('spin');
  });
});

describe('ball odds', () => {
  const ctxWith = (over) => {
    const ctx = ballContext(memoryMatch());
    return { ...ctx, over, phase: phaseOf(over, 20) };
  };
  const withBatter = (ctx, stats) => ({
    ...ctx,
    batter: { ...ctx.batter, stats, form: batterForm(stats) },
  });

  it('a set batter at the death hits more and gets out less than a new one', () => {
    const death = ctxWith(18);
    const set = chances(matchupFactors(withBatter(death, { balls: 30, runs: 40 })));
    const fresh = chances(matchupFactors(withBatter(death, { balls: 1, runs: 0 })));
    expect(set.boundary).toBeGreaterThan(fresh.boundary);
    expect(set.wicket).toBeLessThan(fresh.wicket);
    const labels = matchupFactors(withBatter(death, { balls: 30, runs: 40 })).map((f) => f.label);
    expect(labels).toContain('Set batter at the death: hits more runs');
  });

  it('a spinner on a dry pitch takes more wickets than on a flat one', () => {
    const ctx = ctxWith(10);
    const spinner = {
      ...ctx,
      bowler: { ...ctx.bowler, profile: DEMO_PROFILES[FALCONS].players['Siddh Mirage'] },
    };
    const dry = chances(
      matchupFactors({ ...spinner, conditions: { pitch: 'dry', weather: 'sunny' } }),
    );
    const flat = chances(
      matchupFactors({ ...spinner, conditions: { pitch: 'flat', weather: 'sunny' } }),
    );
    expect(dry.wicket).toBeGreaterThan(flat.wicket);
    expect(flat.boundary).toBeGreaterThan(dry.boundary);
  });
});

describe('conditions', () => {
  it('are the same for the same match and cycle, and described for the UI', () => {
    expect(rollConditions('demo', 3)).toEqual(rollConditions('demo', 3));
    const seen = new Set(Array.from({ length: 40 }, (_, c) => rollConditions('demo', c).pitch));
    expect(seen.size).toBeGreaterThan(1);
    const d = describeConditions({ weather: 'overcast', pitch: 'green' });
    expect(d).toMatchObject({ weatherLabel: 'Overcast', pitchLabel: 'Green' });
    expect(d.favours).toContain('fast');
  });
});

describe('with the database', () => {
  const app = createApp();
  beforeAll(startDb);
  afterAll(stopDb);
  beforeEach(clearDb);
  afterEach(disposeAllSimulators);

  it('rolls new conditions with each cycle and backfills old matches', async () => {
    const old = await ensureMatch({ ...DEMO_MATCH, profiles: null });
    expect(old.conditions).toBeNull();
    const match = await ensureMatch(DEMO_MATCH);
    expect(match.profiles).toEqual(DEMO_PROFILES);
    expect(match.conditions).toEqual(rollConditions('demo', 1));
    const next = await startNewCycle('demo');
    expect(next.conditions).toEqual(rollConditions('demo', 2));
  });

  it('plays a full demo match with skills: valid bowlers, figures that add up', async () => {
    await ensureMatch({ ...DEMO_MATCH, maxOvers: 5 });
    const sim = createSimulator({ matchId: 'demo', seed: 'skills' });
    for (let i = 0; i < 200; i++) {
      const r = await sim.step();
      if (r.type === 'ball' && r.status === 'completed') break;
    }
    const match = await Match.findById('demo').lean();
    expect(match.status).toBe('completed');
    const balls = await Ball.find({ matchId: 'demo' }).lean();
    for (const [i, innings] of match.innings.entries()) {
      const own = balls.filter((b) => b.innings === i + 1);
      const batterRuns = Object.values(innings.stats.batters).reduce((s, b) => s + b.runs, 0);
      expect(batterRuns).toBe(own.reduce((s, b) => s + b.batterRuns, 0));
      const wickets = Object.values(innings.stats.bowlers).reduce((s, b) => s + b.wickets, 0);
      const runOuts = own.filter((b) => b.dismissal === 'runout').length; // not the bowler's
      expect(wickets + runOuts).toBe(innings.state.wickets);
      // One bowler per over, never the same one twice in a row.
      const perOver = [...new Set(own.map((b) => `${b.over}:${b.bowler}`))].map((k) =>
        k.split(':'),
      );
      expect(perOver).toHaveLength(new Set(own.map((b) => b.over)).size);
      for (let o = 1; o < perOver.length; o++) expect(perOver[o][1]).not.toBe(perOver[o - 1][1]);
    }
  });

  it('GET /api/matches/:id/squad gives stars, captains, conditions and the matchup', async () => {
    await ensureMatch(DEMO_MATCH);
    const sim = createSimulator({ matchId: 'demo', seed: 'squad' });
    for (let i = 0; i < 8; i++) await sim.step();

    const res = await request(app).get('/api/matches/demo/squad');
    expect(res.status).toBe(200);
    expect(res.body.hasSkills).toBe(true);
    expect(res.body.conditions).toMatchObject(rollConditions('demo', 1));
    const [hawks, falcons] = res.body.teams;
    expect(hawks).toMatchObject({ team: HAWKS, captain: 'Tejas Rook', viceCaptain: 'Varun Keel' });
    expect(hawks.players).toHaveLength(11);
    expect(hawks.players.find((p) => p.name === 'Tejas Rook')).toMatchObject({
      captain: true,
      bat: 5,
      role: 'Batter',
    });
    expect(hawks.players.filter((p) => p.onStrike)).toHaveLength(1);
    expect(falcons.players.some((p) => p.bowling?.balls > 0)).toBe(true);
    expect(res.body.matchup.factors.length).toBeGreaterThan(0);
    expect(res.body.matchup.chances.boundary).toBeGreaterThan(0);

    expect((await request(app).get('/api/matches/nope/squad')).status).toBe(404);
  });
});

describe('over break', () => {
  it('only the 6th legal ball ends an over', () => {
    expect(endsOver({ isLegal: true, ballInOver: 6 })).toBe(true);
    expect(endsOver({ isLegal: true, ballInOver: 5 })).toBe(false);
    expect(endsOver({ isLegal: false, ballInOver: 6 })).toBe(false);
  });
});
