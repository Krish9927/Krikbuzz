import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { startDb, stopDb } from './helpers/db.js';
import { ensureMatch, DEMO_MATCH } from '../src/lib/matches.js';
import { Match } from '../src/models/Match.js';
import { bootDemo } from '../src/sim/demo.js';
import { disposeAllSimulators } from '../src/sim/simulator.js';
import { drawFixture, FRANCHISES } from '../src/sim/franchises.js';
import { BOWL_TYPES, ROLES } from '../src/sim/profiles.js';

beforeAll(startDb);
afterAll(async () => {
  await disposeAllSimulators();
  await stopDb();
});

const pairKey = (teams) => [...teams].sort().join('|');

describe('franchises', () => {
  it.each(FRANCHISES.map((f) => [f.name, f]))('%s has a complete side', (_, f) => {
    const names = Object.keys(f.players);
    expect(names).toHaveLength(11);
    expect(names).toEqual(expect.arrayContaining([f.captain, f.viceCaptain]));
    expect(names.some((n) => f.players[n].role === 'Wicketkeeper')).toBe(true);
    for (const n of names) {
      const p = f.players[n];
      expect(ROLES).toContain(p.role);
      for (const stars of [p.bat, p.intent]) expect(stars).toBeGreaterThanOrEqual(1);
      for (const stars of [p.bat, p.bowl, p.intent]) expect(stars).toBeLessThanOrEqual(5);
      expect(p.career.matches).toBeGreaterThan(0);
    }
    for (const n of names.slice(-5)) {
      expect(f.players[n].bowl).toBeGreaterThanOrEqual(3); // the last five bowl
      expect(BOWL_TYPES).toContain(f.players[n].bowlType);
    }
  });

  it('replaces a stored match of the old sides at boot, but not one of these sides', async () => {
    const stored = () => Match.findById(DEMO_MATCH.id).lean();
    await ensureMatch(DEMO_MATCH);
    await bootDemo({ autostart: false, tossMs: 15_000 });
    const first = await stored();
    expect(first).toMatchObject({ cycle: 2, toss: { status: 'open' } });
    for (const t of first.teams) expect(FRANCHISES.map((f) => f.name)).toContain(t);
    await bootDemo({ autostart: false, tossMs: 15_000 });
    expect(await stored()).toMatchObject({ cycle: 2, teams: first.teams });

    // Right sides in the wrong shirts are replaced too.
    const [a, b] = first.teams;
    const kits = { [a]: first.kits[b], [b]: first.kits[a] };
    await Match.updateOne({ _id: DEMO_MATCH.id }, { kits });
    await bootDemo({ autostart: false, tossMs: 15_000 });
    expect((await stored()).cycle).toBe(3);
  });

  it('draws yellow against red, never sharing a player or repeating the last pair', () => {
    const seen = new Set();
    let previous = [];
    for (let i = 0; i < 500; i++) {
      const fixture = drawFixture(previous, () => (i * 0.618034) % 1);
      const [yellow, red] = fixture.teams;
      const colour = (name) => FRANCHISES.find((f) => f.name === name).colour;
      expect(fixture.kits).toEqual({ [yellow]: 'yellow', [red]: 'red' });
      expect(colour(yellow)).toBe('yellow');
      expect(colour(red)).toBe('red');
      expect(new Set([...fixture.squads[yellow], ...fixture.squads[red]]).size).toBe(22);
      expect(pairKey(fixture.teams)).not.toBe(pairKey(previous));
      previous = fixture.teams;
      for (const t of fixture.teams) seen.add(t);
    }
    expect(seen.size).toBe(FRANCHISES.length);
  });
});
