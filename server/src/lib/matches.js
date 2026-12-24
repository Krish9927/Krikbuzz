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

function freshInnings(teams, maxOvers) {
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

/** Starts the next cycle: fresh first innings, cycle + 1. lastSeq is kept. */
export async function startNewCycle(matchId) {
  const match = await Match.findById(matchId);
  if (!match) throw new Error(`Match ${matchId} not found`);
  const updated = await Match.findOneAndUpdate(
    { _id: matchId },
    {
      $set: {
        status: 'live',
        currentInnings: 0,
        innings: freshInnings(match.teams, match.maxOvers),
        result: null,
        completedAt: null,
        conditions: match.profiles ? rollConditions(matchId, match.cycle + 1) : null,
      },
      $inc: { cycle: 1 },
    },
    { returnDocument: 'after' },
  );
  // The board is per cycle: mark the new cycle's (empty) Redis set as built so scores count.
  await rebuildLeaderboard(matchId, updated.cycle).catch((err) =>
    console.error(`[leaderboard] new cycle rebuild failed: ${err.message}`),
  );
  getHub().publish(matchId, JSON.stringify({ type: 'cycle', match: matchSummary(updated) }));
  return updated;
}

/** The match fields clients need, without simulator internals. */
export function matchSummary(match) {
  return {
    id: match._id,
    title: match.title,
    teams: match.teams,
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
  };
}
