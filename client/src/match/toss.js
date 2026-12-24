// The toss and the shirt colours of a match (server/src/lib/toss.js decides both).

/** Points for calling the toss right (TOSS_POINTS on the server). */
export const TOSS_POINTS = 5;

export const tossOpen = (match) => match.toss?.status === 'open';

/** 'red' or 'yellow': the shirts a team wears in this match. */
export const kitOf = (match, team) =>
  match.kits?.[team] ?? (match.teams.indexOf(team) === 1 ? 'yellow' : 'red');

/** The shirts of the side batting now: they pick the set of videos. */
export const battingKit = (match) => kitOf(match, match.innings[match.currentInnings].battingTeam);

/** "Hawks won the toss and chose to bat", or null before the toss or without one. */
export const tossResult = (match) =>
  match.toss?.status === 'done'
    ? `${match.toss.winner} won the toss and chose to ${match.toss.decision}`
    : null;

/**
 * Notes on this device's clock when toss predictions close. The server sends the time left, so a
 * wrong clock here does not matter; call it as soon as the message arrives.
 */
export function stampToss(msg, now = Date.now()) {
  const toss = msg.match?.toss;
  if (toss?.status !== 'open') return msg;
  return {
    ...msg,
    match: { ...msg.match, toss: { ...toss, endsAt: now + toss.remainingMs } },
  };
}
