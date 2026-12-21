import { Match } from '../models/Match.js';
import { createInnings } from './scoring.js';
import { getHub } from '../realtime/hub.js';

function freshInnings(teams, maxOvers) {
  return [{ battingTeam: teams[0], bowlingTeam: teams[1], state: createInnings({ maxOvers }) }];
}

/** Creates the match if it does not exist. Returns the stored match. */
export async function ensureMatch({ id, title, teams, maxOvers = 20 }) {
  return Match.findOneAndUpdate(
    { _id: id },
    {
      $setOnInsert: {
        title,
        teams,
        maxOvers,
        innings: freshInnings(teams, maxOvers),
      },
    },
    { upsert: true, returnDocument: 'after' },
  );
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
      },
      $inc: { cycle: 1 },
    },
    { returnDocument: 'after' },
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
