// Moments worth an alert on one delivery: wicket, four, six, a batter's fifty or hundred, and a
// bowler's hat-trick. Pure: the stats before and after the ball come from sim/model.js.

export const EVENT_TYPES = ['wicket', 'hattrick', 'hundred', 'fifty', 'six', 'four'];

/**
 * Events for a scored ball, most important first. `before`/`after` are the innings stats around
 * it (null for a match without squads: then only wicket, four and six can be told).
 */
export function ballEvents(
  ball,
  { before = null, after = null, batter = null, bowler = null } = {},
) {
  const events = [];
  if (ball.wicket) events.push('wicket');
  const streak = bowler && after?.bowlers?.[bowler]?.streak;
  if (ball.wicket && streak === 3) events.push('hattrick');
  if (batter && after?.batters?.[batter]) {
    const was = before?.batters?.[batter]?.runs ?? 0;
    const now = after.batters[batter].runs;
    if (was < 100 && now >= 100) events.push('hundred');
    else if (was < 50 && now >= 50) events.push('fifty');
  }
  // Off the bat (a no-ball can still go for four or six).
  const offBat = ball.extra === null || ball.extra === 'noball';
  if (offBat && ball.batterRuns === 6) events.push('six');
  if (offBat && ball.batterRuns === 4) events.push('four');
  return events;
}
