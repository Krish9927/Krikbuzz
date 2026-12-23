// The cricket logic behind each simulated ball. Pure functions, no I/O.
//
// 1. Who bowls: at the start of each over the captain picks a bowler for the phase and the
//    conditions (quicks up front, spin in the middle, death specialists at the end), never the
//    same bowler twice in a row and never more than his quota of overs.
// 2. How likely each outcome is: the base T20 odds (outcomes.js) are bent by the phase, the
//    batter's and bowler's stars, the batter's hitting intent, how set the batter is, the
//    bowler's form, the pitch and weather against the bowler's type, and the chase.
// The same random number still picks the outcome, so a match stays reproducible from its seed.

import { OUTCOMES } from './outcomes.js';
import { BOWLERS_PER_SIDE, bowlerFor, initialLineup } from '../lib/players.js';
import { hasProfiles, profileOf } from './profiles.js';

const BALLS_PER_OVER = 6;

/** The over the next delivery belongs to. */
export const upcomingOver = (state) =>
  state.overLegalBalls === BALLS_PER_OVER ? state.over + 1 : state.over;

/** 'powerplay' | 'middle' | 'death' for a 0-based over. */
export function phaseOf(over, maxOvers) {
  const powerplay = Math.max(1, Math.round(maxOvers * 0.3));
  const death = Math.max(1, Math.round(maxOvers * 0.2));
  if (over < powerplay) return 'powerplay';
  if (over >= maxOvers - death) return 'death';
  return 'middle';
}

/** A batter's form from his innings so far. */
export function batterForm(s = {}) {
  const balls = s.balls ?? 0;
  const runs = s.runs ?? 0;
  const strikeRate = balls ? (runs * 100) / balls : 0;
  const settled = balls >= 20 ? 'set' : balls >= 8 ? 'settling' : 'new';
  return { settled, hot: balls >= 10 && strikeRate >= 160, strikeRate: Math.round(strikeRate) };
}

/** A bowler's form from his spell so far. */
export function bowlerForm(s = {}) {
  const balls = s.balls ?? 0;
  const economy = balls ? (s.runs * BALLS_PER_OVER) / balls : 0;
  let spell = 'fresh';
  if ((s.wickets ?? 0) >= 2) spell = 'on a roll';
  else if (balls >= 12 && economy >= 10) spell = 'expensive';
  else if (balls > 0) spell = 'steady';
  return { spell, economy: Math.round(economy * 100) / 100 };
}

const emptyStats = () => ({ batters: {}, bowlers: {} });

/** Batting and bowling figures after one stored delivery. Returns a new object. */
export function nextStats(stats, ball, { batter, bowler }) {
  const out = {
    batters: { ...(stats?.batters ?? {}) },
    bowlers: { ...(stats?.bowlers ?? {}) },
  };
  if (batter) {
    const b = { runs: 0, balls: 0, fours: 0, sixes: 0, out: false, ...out.batters[batter] };
    b.runs += ball.batterRuns;
    if (ball.extra !== 'wide') b.balls += 1;
    if (ball.extra === null && ball.batterRuns === 4) b.fours += 1;
    if (ball.extra === null && ball.batterRuns === 6) b.sixes += 1;
    if (ball.wicket) b.out = true;
    out.batters[batter] = b;
  }
  if (bowler) {
    const w = { balls: 0, runs: 0, wickets: 0, streak: 0, ...out.bowlers[bowler] };
    const bowlersWicket = ball.wicket && ball.dismissal !== 'runout';
    if (ball.isLegal) w.balls += 1;
    // Wickets in consecutive legal balls by this bowler (3 = hat-trick). Wides and no-balls are
    // not legal balls, so they neither count nor break it.
    if (ball.isLegal) w.streak = bowlersWicket ? w.streak + 1 : 0;
    // Byes and leg-byes are not the bowler's fault.
    if (ball.extra !== 'bye' && ball.extra !== 'legbye') w.runs += ball.runs;
    if (bowlersWicket) w.wickets += 1;
    out.bowlers[bowler] = w;
  }
  return out;
}

/** How well a bowler suits this over: higher is better. */
function bowlerScore({ profile, phase, conditions, innings, quotaLeft, reserve, spell }) {
  const { bowlType, death, bowl } = profile;
  const { pitch, weather } = conditions ?? {};
  let score = bowl * 0.8;
  if (phase === 'powerplay') {
    if (bowlType === 'fast' || bowlType === 'medium') score += 2;
    if (bowlType === 'spin') score -= 1;
    if ((pitch === 'green' || weather === 'overcast') && bowlType !== 'spin') score += 1;
    // Keep the death specialists' overs for the end.
    if (death && quotaLeft <= reserve) score -= 4;
  } else if (phase === 'middle') {
    if (bowlType === 'spin') score += 2;
    if (bowlType === 'medium') score += 1;
    if (pitch === 'dry' && bowlType === 'spin') score += 1;
    if (death && quotaLeft <= reserve) score -= 4;
  } else {
    if (death) score += 3;
    if (bowlType === 'fast') score += 1;
    if (bowlType === 'spin') score -= weather === 'dew' && innings === 2 ? 2 : 1;
  }
  if (pitch === 'dry' && bowlType === 'spin') score += 0.5;
  if (spell.spell === 'on a roll') score += 1;
  if (spell.spell === 'expensive') score -= 1;
  return score;
}

/**
 * Captain's choice of bowler for `over`. Keeps every remaining over bowlable: no bowler twice
 * in a row and nobody past ceil(maxOvers / 5) overs. Falls back to the plain rotation.
 */
export function chooseBowler({ match, innings, over }) {
  const squad = match.squads?.[innings.bowlingTeam] ?? [];
  const bowlers = squad.slice(-BOWLERS_PER_SIDE);
  if (!bowlers.length) return null;
  const maxOvers = innings.state.maxOvers ?? match.maxOvers;
  const quota = Math.ceil(maxOvers / bowlers.length);
  const stats = innings.stats ?? emptyStats();
  const previous = innings.lineup?.bowler ?? null;
  const used = (name) => Math.ceil((stats.bowlers[name]?.balls ?? 0) / BALLS_PER_OVER);
  const left = Object.fromEntries(bowlers.map((n) => [n, quota - used(n)]));
  const after = maxOvers - over - 1; // overs still to bowl after this one

  const feasible = (pick) => {
    const rest = bowlers.map((n) => left[n] - (n === pick ? 1 : 0));
    if (rest.reduce((a, b) => a + b, 0) < after) return false;
    // The bowler of this over cannot bowl the next one, so he fits in one fewer slot.
    return bowlers.every((n, i) =>
      n === pick ? rest[i] <= Math.floor(after / 2) : rest[i] <= Math.ceil(after / 2),
    );
  };

  const phase = phaseOf(over, maxOvers);
  // Overs each death specialist keeps back for the death overs.
  const deathOvers = Array.from({ length: maxOvers }, (_, o) => phaseOf(o, maxOvers)).filter(
    (p) => p === 'death',
  ).length;
  const specialists = bowlers.filter((n) => profileOf(match, innings.bowlingTeam, n).death).length;
  const reserve = specialists ? Math.min(quota, Math.ceil(deathOvers / specialists)) : 0;
  const candidates = bowlers.filter((n) => n !== previous && left[n] > 0);
  const pool = candidates.filter(feasible);
  const ranked = (pool.length ? pool : candidates)
    .map((name, order) => ({
      name,
      order,
      score: bowlerScore({
        profile: profileOf(match, innings.bowlingTeam, name),
        phase,
        conditions: match.conditions,
        innings: match.currentInnings + 1,
        quotaLeft: left[name],
        reserve,
        spell: bowlerForm(stats.bowlers[name]),
      }),
    }))
    .sort((a, b) => b.score - a.score || a.order - b.order);
  return ranked[0]?.name ?? bowlerFor(squad, over) ?? null;
}

/** The bowler of the next delivery: the one already bowling this over, or the captain's pick. */
export function upcomingBowler(match, innings) {
  const squad = match.squads?.[innings.bowlingTeam] ?? [];
  const over = upcomingOver(innings.state);
  if (!hasProfiles(match)) return bowlerFor(squad, over) ?? null;
  if (innings.lineup?.bowlerOver === over && innings.lineup.bowler) return innings.lineup.bowler;
  return chooseBowler({ match, innings, over });
}

/** Everything the odds depend on for the next delivery of the innings in progress. */
export function ballContext(match) {
  const innings = match.innings[match.currentInnings];
  const { state } = innings;
  const lineup = innings.lineup ?? initialLineup();
  const stats = innings.stats ?? emptyStats();
  const over = upcomingOver(state);
  const batterName = match.squads?.[innings.battingTeam]?.[lineup.striker] ?? null;
  const bowlerName = upcomingBowler(match, innings);
  const leaders = match.profiles ?? {};
  const ballsLeft = state.maxOvers * BALLS_PER_OVER - state.legalBalls;
  return {
    over,
    phase: phaseOf(over, state.maxOvers),
    innings: match.currentInnings + 1,
    conditions: match.conditions ?? null,
    batter: batterName && {
      name: batterName,
      team: innings.battingTeam,
      profile: profileOf(match, innings.battingTeam, batterName),
      stats: stats.batters[batterName] ?? null,
      form: batterForm(stats.batters[batterName]),
      captain: leaders[innings.battingTeam]?.captain === batterName,
    },
    bowler: bowlerName && {
      name: bowlerName,
      team: innings.bowlingTeam,
      profile: profileOf(match, innings.bowlingTeam, bowlerName),
      stats: stats.bowlers[bowlerName] ?? null,
      form: bowlerForm(stats.bowlers[bowlerName]),
    },
    chase:
      state.target === null
        ? null
        : {
            need: state.target - state.runs,
            ballsLeft,
            requiredRate: ballsLeft ? ((state.target - state.runs) * 6) / ballsLeft : 0,
          },
  };
}

/**
 * The reasons this delivery leans one way. Each factor multiplies the weight of:
 * B boundaries, W wickets, D dots, S singles/twos, E extras. `side` is who it helps.
 */
export function matchupFactors(ctx) {
  const f = [];
  const add = (label, side, m) => f.push({ label, side, ...m });
  const { phase, batter, bowler, conditions } = ctx;
  const type = bowler?.profile.bowlType;
  const pace = type === 'fast' || type === 'medium';

  if (phase === 'powerplay') add('Powerplay: field up', 'bat', { B: 1.15 });
  if (phase === 'middle')
    add('Middle overs: singles, fewer boundaries', 'bowl', { B: 0.85, S: 1.15 });
  if (phase === 'death') add('Death overs: everyone swings', 'bat', { B: 1.3, W: 1.25, D: 0.85 });

  if (batter && bowler) {
    const diff = batter.profile.bat - Math.max(1, bowler.profile.bowl);
    if (diff > 0)
      add(`${batter.name} outclasses the bowler`, 'bat', { B: 1 + 0.08 * diff, W: 1 - 0.1 * diff });
    if (diff < 0)
      add(`${bowler.name} has the edge in skill`, 'bowl', {
        B: 1 + 0.08 * diff,
        W: 1 - 0.1 * diff,
      });
  }
  if (batter) {
    const k = batter.profile.intent - 3;
    if (k > 0)
      add('Aggressive batter: big shots, more risk', 'bat', {
        B: 1 + 0.12 * k,
        W: 1 + 0.08 * k,
        D: 1 - 0.05 * k,
      });
    if (k < 0)
      add('Careful batter: rotates the strike', 'bowl', {
        B: 1 + 0.12 * k,
        W: 1 + 0.08 * k,
        S: 1.1,
      });

    const { settled, hot } = batter.form;
    if (settled === 'set') add(`${batter.name} is set`, 'bat', { B: 1.25, W: 0.75 });
    if (settled === 'settling')
      add(`${batter.name} is getting settled`, 'bat', { B: 1.05, W: 0.9 });
    if (settled === 'new') add('New batter at the crease', 'bowl', { B: 0.8, W: 1.25 });
    if (settled === 'set' && phase === 'death')
      add('Set batter at the death: hits more runs', 'bat', { B: 1.15 });
    if (hot) add(`${batter.name} is in hot form`, 'bat', { B: 1.1 });
    if (batter.captain) add("Captain's calm head", 'bat', { W: 0.95 });
  }
  if (bowler) {
    if (bowler.profile.death && phase === 'death')
      add('Death-overs specialist: yorkers', 'bowl', { B: 0.8, W: 1.1 });
    if (bowler.form.spell === 'on a roll') add(`${bowler.name} is on a roll`, 'bowl', { W: 1.1 });
    if (bowler.form.spell === 'expensive')
      add(`${bowler.name} is being hit around`, 'bat', { B: 1.1 });
    if (type === 'spin') add('Spinner: fewer wides', 'bowl', { E: 0.6 });
    if (type === 'fast') add('Fast bowler: pace off the bat', 'bat', { B: 1.05, E: 1.15 });
  }
  if (conditions && bowler) {
    const { pitch, weather } = conditions;
    if (pitch === 'green' && pace) add('Green pitch helps the seamers', 'bowl', { W: 1.3, B: 0.9 });
    if (pitch === 'green' && type === 'spin')
      add('Green pitch: little for spin', 'bat', { W: 0.9 });
    if (pitch === 'dry' && type === 'spin')
      add('Dry pitch: the ball grips and turns', 'bowl', { W: 1.35, B: 0.9 });
    if (pitch === 'dry' && type === 'fast')
      add('Dry pitch: slow for the quicks', 'bat', { W: 0.95 });
    if (pitch === 'flat') add('Flat pitch: a batting paradise', 'bat', { B: 1.2, W: 0.85 });
    if (weather === 'overcast' && pace) add('Overcast: the ball swings', 'bowl', { W: 1.15 });
    if (weather === 'humid' && type === 'medium')
      add('Humid air: extra movement', 'bowl', { W: 1.1 });
    if (weather === 'sunny') add('Sunny: good batting light', 'bat', { B: 1.05 });
    if (weather === 'dew' && ctx.innings === 2) {
      add(
        'Dew: wet ball, hard to grip',
        'bat',
        type === 'spin' ? { W: 0.8, B: 1.1, E: 1.3 } : { E: 1.15 },
      );
    }
  }
  if (ctx.chase) {
    const rr = ctx.chase.requiredRate;
    if (rr > 12)
      add(`Chase pressure: ${rr.toFixed(1)} an over needed`, 'bowl', { B: 1.15, W: 1.2 });
    else if (rr < 6) add('Easy chase: playing it safe', 'bowl', { B: 0.9, W: 0.85 });
  }
  return f;
}

const clamp = (x) => Math.min(3, Math.max(0.3, x));

/** The outcome weights after every factor. Same order as OUTCOMES. */
export function outcomeWeights(factors) {
  const m = { B: 1, W: 1, D: 1, S: 1, E: 1 };
  for (const f of factors) for (const k of Object.keys(m)) if (f[k] !== undefined) m[k] *= f[k];
  for (const k of Object.keys(m)) m[k] = clamp(m[k]);
  return OUTCOMES.map(({ weight, outcome }) => {
    if (outcome.extra) return weight * m.E;
    if (outcome.wicket) return weight * m.W;
    if (outcome.runs === 0) return weight * m.D;
    if (outcome.runs === 4 || outcome.runs === 6) return weight * m.B;
    return weight * m.S;
  });
}

/** Picks an outcome for this context with a number in [0, 1). */
export function pickContextOutcome(random, ctx) {
  const weights = outcomeWeights(matchupFactors(ctx));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = random * total;
  for (let i = 0; i < OUTCOMES.length; i++) {
    if (r < weights[i]) return { ...OUTCOMES[i].outcome };
    r -= weights[i];
  }
  return { ...OUTCOMES[0].outcome };
}

/** Chances of a boundary and a wicket on the next ball, in percent, for the Conditions tab. */
export function chances(factors) {
  const weights = outcomeWeights(factors);
  const total = weights.reduce((a, b) => a + b, 0);
  const pct = (pred) =>
    Math.round(
      (OUTCOMES.reduce((s, o, i) => s + (pred(o.outcome) ? weights[i] : 0), 0) * 1000) / total,
    ) / 10;
  return {
    boundary: pct((o) => !o.extra && (o.runs === 4 || o.runs === 6)),
    wicket: pct((o) => o.wicket),
    dot: pct((o) => !o.extra && !o.wicket && o.runs === 0),
  };
}
