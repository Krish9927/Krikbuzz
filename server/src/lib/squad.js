import { Match } from '../models/Match.js';
import { NEUTRAL, profileOf } from '../sim/profiles.js';
import { describeConditions } from '../sim/conditions.js';
import {
  ballContext,
  batterForm,
  bowlerForm,
  chances,
  matchupFactors,
  upcomingOver,
} from '../sim/model.js';

/** Squads with skills and live figures, the conditions and the next ball's matchup. */
export function squadView(match) {
  const current = match.innings[match.currentInnings];
  const lineup = current?.lineup ?? null;
  const live = match.status === 'live';

  const teams = match.teams.map((team) => {
    const names = match.squads?.[team] ?? [];
    const batted = match.innings.find((i) => i.battingTeam === team);
    const bowled = match.innings.find((i) => i.bowlingTeam === team);
    const leaders = match.profiles?.[team] ?? {};
    return {
      team,
      captain: leaders.captain ?? null,
      viceCaptain: leaders.viceCaptain ?? null,
      players: names.map((name, index) => {
        const profile = match.profiles ? profileOf(match, team, name) : NEUTRAL;
        const bat = batted?.stats?.batters?.[name] ?? null;
        const bowl = bowled?.stats?.bowlers?.[name] ?? null;
        const batting = live && current.battingTeam === team && lineup;
        return {
          name,
          order: index + 1,
          ...profile,
          captain: leaders.captain === name,
          viceCaptain: leaders.viceCaptain === name,
          batting: bat && { ...bat, ...batterForm(bat) },
          bowling: bowl && { ...bowl, ...bowlerForm(bowl) },
          onStrike: Boolean(batting) && index === lineup.striker,
          nonStriker: Boolean(batting) && index === lineup.nonStriker,
          bowlingNow:
            live &&
            current.bowlingTeam === team &&
            lineup?.bowler === name &&
            lineup.bowlerOver === upcomingOver(current.state),
        };
      }),
    };
  });

  let matchup = null;
  if (live && match.squads) {
    const ctx = ballContext(match);
    const factors = matchupFactors(ctx);
    matchup = {
      over: ctx.over + 1,
      phase: ctx.phase,
      batter: ctx.batter && { name: ctx.batter.name, ...ctx.batter.form },
      bowler: ctx.bowler && {
        name: ctx.bowler.name,
        bowlType: ctx.bowler.profile.bowlType,
        ...ctx.bowler.form,
      },
      factors: factors.map(({ label, side }) => ({ label, side })),
      chances: chances(factors),
    };
  }

  return {
    matchId: match._id,
    cycle: match.cycle,
    lastSeq: match.lastSeq,
    hasSkills: Boolean(match.profiles),
    conditions: describeConditions(match.conditions),
    teams,
    matchup,
  };
}

export async function getSquadView(matchId) {
  const match = await Match.findById(matchId).lean();
  return match ? squadView(match) : null;
}
