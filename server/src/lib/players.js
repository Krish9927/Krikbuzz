// Pure player bookkeeping: who faces and who bowls each delivery. Kept apart from the
// scoring engine so the rules stay readable and both can be tested on their own.

export const BOWLERS_PER_SIDE = 5;

/** Openers at 0 and 1; the next batter in is squad[2]. */
export const initialLineup = () => ({ striker: 0, nonStriker: 1, next: 2 });

/** The last 5 of the bowling XI bowl in turn, so nobody bowls two overs in a row. */
export function bowlerFor(bowlingSquad, overIndex) {
  const bowlers = bowlingSquad.slice(-BOWLERS_PER_SIDE);
  return bowlers[overIndex % bowlers.length];
}

/** Runs the batters physically ran on this delivery (not penalty runs, not boundaries' parity). */
function runsRun(ball) {
  if (ball.extra === 'wide') return ball.runs - 1; // the 1 is a penalty
  if (ball.extra === 'noball') return ball.batterRuns;
  return ball.runs;
}

/**
 * Lineup after a delivery (squad indexes). `ball` is the scored ball from applyBall.
 * Order: batters cross on odd runs, the dismissed striker is replaced by the next batter,
 * then the strike changes at the end of the over.
 */
export function nextLineup(lineup, ball, { overComplete }) {
  let { striker, nonStriker, next } = lineup;
  const dismissed = ball.wicket ? lineup.striker : null;

  if (runsRun(ball) % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
  if (dismissed !== null) {
    if (striker === dismissed) striker = next;
    else nonStriker = next;
    next += 1;
  }
  if (overComplete) [striker, nonStriker] = [nonStriker, striker];
  return { striker, nonStriker, next };
}
