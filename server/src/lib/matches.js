import { Match } from '../models/Match.js';
import { createInnings, oversString } from './scoring.js';
import { getHub } from '../realtime/hub.js';
import { rebuildLeaderboard } from './predictions.js';
import { DEMO_PROFILES } from '../sim/profiles.js';
import { rollConditions } from '../sim/conditions.js';

/** The demo match the simulator plays. GET /api/matches always includes it. */
export const DEMO_MATCH = {
  id: 'demo',
  title: 'Harbour Hawks vs Desert Falcons',
  teams: ['Harbour Hawks', 'Desert Falcons'],
  maxOvers: 20,
  // Invented players, in batting order. The last five bowl.
  squads: {
    'Harbour Hawks': [
      'Arin Vale',
      'Kabir Moss',
      'Tejas Rook',
      'Ishan Pike',
      'Rohan Delt',
      'Milan Shore',
      'Varun Keel',
      'Neel Brask',
      'Omkar Tide',
      'Sahil Fenn',
      'Yash Corrow',
    ],
    'Desert Falcons': [
      'Dev Marlow',
      'Aakash Dune',
      'Pranav Sable',
      'Ritvik Haze',
      'Zubin Crest',
      'Harsh Ember',
      'Kunal Drift',
      'Siddh Mirage',
      'Tarun Flint',
      'Anay Quill',
      'Lakshay Torr',
    ],
  },
  profiles: DEMO_PROFILES,
};

export const KITS = ['red', 'yellow'];

/** Gives one side the red shirts and the other the yellow ones, at random. */
export function pickKits(teams, random = Math.random) {
  const [a, b] = random() < 0.5 ? KITS : [...KITS].reverse();
  return { [teams[0]]: a, [teams[1]]: b };
}

/** A team's shirt colour (matches stored before there were colours: first side red). */
export const kitOf = (match, team) =>
  match.kits?.[team] ?? KITS[match.teams.indexOf(team) === 1 ? 1 : 0];

/** A toss whose predictions close in `ms`. */
export const openToss = (ms) => ({
  status: 'open',
  closesAt: new Date(Date.now() + ms),
  winner: null,
  decision: null,
});

/** The toss for clients. The time left travels as a duration, so their clocks don't matter. */
function tossJson(toss) {
  if (!toss) return null;
  if (toss.status === 'done') {
    return { status: 'done', winner: toss.winner, decision: toss.decision };
  }
  return { status: 'open', remainingMs: Math.max(0, new Date(toss.closesAt) - Date.now()) };
}

export function freshInnings(teams, maxOvers) {
  return [{ battingTeam: teams[0], bowlingTeam: teams[1], state: createInnings({ maxOvers }) }];
}

/** Creates the match if it does not exist. Returns the stored match. */
export async function ensureMatch({
  id,
  title,
  teams,
  maxOvers = 20,
  squads = null,
  profiles = null,
  kits = pickKits(teams),
}) {
  const match = await Match.findOneAndUpdate(
    { _id: id },
    {
      $setOnInsert: {
        title,
        teams,
        maxOvers,
        squads,
        profiles,
        conditions: profiles ? rollConditions(id, 1) : null,
        kits,
        innings: freshInnings(teams, maxOvers),
      },
    },
    { upsert: true, returnDocument: 'after' },
  );
  // Matches stored before squads existed get them now; nothing else is touched.
  // Same for player skills and conditions, added later still.
  if (profiles && !match.profiles) {
    return Match.findOneAndUpdate(
      { _id: id, profiles: null },
      {
        $set: {
          profiles,
          conditions: rollConditions(id, match.cycle),
          ...(squads && !match.squads ? { squads } : {}),
        },
      },
      { returnDocument: 'after' },
    ).then((m) => m ?? Match.findById(id));
  }
  if (squads && !match.squads) {
    return Match.findOneAndUpdate(
      { _id: id, squads: null },
      { $set: { squads } },
      { returnDocument: 'after' },
    ).then((m) => m ?? Match.findById(id));
  }
  return match;
}

/**
 * Starts the next cycle: fresh first innings, new shirt colours, cycle + 1. lastSeq is kept.
 * With `tossMs` it begins with a toss, whose predictions stay open that long. With `fixture`
 * (sim/franchises.js) other sides play: { title, teams, kits, squads, profiles }. `toss` is one
 * already decided, and `overlay` its video.
 */
export async function startNewCycle(
  matchId,
  { tossMs = 0, fixture = null, toss = null, overlay = null } = {},
) {
  const match = await Match.findById(matchId);
  if (!match) throw new Error(`Match ${matchId} not found`);
  const updated = await Match.findOneAndUpdate(
    { _id: matchId },
    {
      $set: {
        status: 'live',
        currentInnings: 0,
        kits: pickKits(match.teams),
        ...fixture,
        innings: freshInnings(fixture?.teams ?? match.teams, match.maxOvers),
        result: null,
        completedAt: null,
        toss: toss ?? (tossMs > 0 ? openToss(tossMs) : null),
        next: null,
        conditions:
          (fixture?.profiles ?? match.profiles) ? rollConditions(matchId, match.cycle + 1) : null,
      },
      $inc: { cycle: 1 },
    },
    { returnDocument: 'after' },
  );
  // The board is per cycle: mark the new cycle's (empty) Redis set as built so scores count.
  await rebuildLeaderboard(matchId, updated.cycle).catch((err) =>
    console.error(`[leaderboard] new cycle rebuild failed: ${err.message}`),
  );
  getHub().publish(
    matchId,
    JSON.stringify({ type: 'cycle', match: matchSummary(updated), ...(overlay && { overlay }) }),
  );
  return updated;
}

/** The next match for clients: they can call its toss now. */
const nextJson = ({ next, cycle }) =>
  next && { cycle: cycle + 1, title: next.title, teams: next.teams, kits: next.kits };

/** The match fields clients need, without simulator internals. */
export function matchSummary(match) {
  return {
    id: match._id,
    title: match.title,
    teams: match.teams,
    kits: Object.fromEntries(match.teams.map((t) => [t, kitOf(match, t)])),
    toss: tossJson(match.toss),
    next: nextJson(match) ?? null,
    maxOvers: match.maxOvers,
    status: match.status,
    cycle: match.cycle,
    currentInnings: match.currentInnings,
    innings: match.innings.map((i) => ({
      battingTeam: i.battingTeam,
      bowlingTeam: i.bowlingTeam,
      state: i.state,
    })),
    result: match.result,
    lastSeq: match.lastSeq,
  };
}

/** All matches for the list screen, demo first, then the most recently updated. */
export async function listMatches() {
  await ensureMatch(DEMO_MATCH); // recreate it if the database was wiped
  const matches = await Match.find().sort({ updatedAt: -1 }).lean();
  const isDemo = (m) => m._id === DEMO_MATCH.id;
  return [...matches.filter(isDemo), ...matches.filter((m) => !isDemo(m))].map(matchListItem);
}

/** One row of GET /api/matches, with the score of the innings in progress. */
export function matchListItem(match) {
  const innings = match.innings[match.currentInnings];
  const { state } = innings;
  return {
    id: match._id,
    title: match.title,
    teams: match.teams,
    kits: Object.fromEntries(match.teams.map((t) => [t, kitOf(match, t)])),
    tossOpen: match.toss?.status === 'open',
    status: match.status,
    cycle: match.cycle,
    result: match.result,
    lastSeq: match.lastSeq,
    score: {
      innings: match.currentInnings + 1,
      battingTeam: innings.battingTeam,
      runs: state.runs,
      wickets: state.wickets,
      overs: oversString(state.legalBalls),
      target: state.target,
    },
    // Every innings so far, in order.
    innings: match.innings.map((i) => ({
      battingTeam: i.battingTeam,
      runs: i.state.runs,
      wickets: i.state.wickets,
      overs: oversString(i.state.legalBalls),
    })),
  };
}
