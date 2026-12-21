// Pure helpers for the match centre. No React here, so they are easy to test.

/** "5.4" -> 34 legal balls. */
export function legalBallsFrom(overs) {
  const [o, b = '0'] = String(overs).split('.');
  return Number(o) * 6 + Number(b);
}

/** Runs per over to 2 decimals; 0 before the first legal ball. */
export function runRate(runs, legalBalls) {
  if (!legalBalls) return 0;
  return Math.round(((runs * 6) / legalBalls) * 100) / 100;
}

const oversOf = (legalBalls) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

/** The newest ball of the innings in progress, or null if it has no ball yet. */
export function latestBallOfInnings(match, balls) {
  if (!match) return null;
  const last = balls.at(-1);
  if (!last) return null;
  const current = last.cycle === match.cycle && last.innings === match.currentInnings + 1;
  return current ? last : null;
}

/**
 * Scoreboard numbers. They come from the latest ball's scoreAfter when it belongs to the
 * innings in progress; otherwise (no ball yet, new innings, new cycle) from the match summary.
 */
export function currentScore(match, balls) {
  if (!match) return null;
  const innings = match.innings[match.currentInnings];
  const latest = latestBallOfInnings(match, balls);

  const runs = latest ? latest.scoreAfter.runs : innings.state.runs;
  const wickets = latest ? latest.scoreAfter.wickets : innings.state.wickets;
  const overs = latest ? latest.scoreAfter.overs : oversOf(innings.state.legalBalls);
  const legalBalls = legalBallsFrom(overs);
  const target = innings.state.target ?? null;

  return {
    innings: match.currentInnings + 1,
    battingTeam: innings.battingTeam,
    bowlingTeam: innings.bowlingTeam,
    runs,
    wickets,
    overs,
    runRate: runRate(runs, legalBalls),
    target,
    need: target === null ? null : Math.max(0, target - runs),
    ballsLeft: target === null ? null : Math.max(0, match.maxOvers * 6 - legalBalls),
    striker: latest?.batter ?? null,
    bowler: latest?.bowler ?? null,
  };
}

/** Balls of the over in progress (or the one just finished), in order. */
export function thisOver(match, balls) {
  const latest = latestBallOfInnings(match, balls);
  if (!latest) return [];
  return balls.filter(
    (b) => b.cycle === latest.cycle && b.innings === latest.innings && b.over === latest.over,
  );
}

/** A short chip for one delivery: { text, kind, label } (label is for screen readers). */
export function ballChip(ball) {
  if (ball.wicket) return { text: 'W', kind: 'wicket', label: 'Wicket' };
  switch (ball.extra) {
    case 'wide':
      return {
        text: ball.runs > 1 ? `${ball.runs}Wd` : 'Wd',
        kind: 'extra',
        label: ball.runs > 1 ? `Wide, ${ball.runs} runs` : 'Wide',
      };
    case 'noball':
      return {
        text: ball.runs > 1 ? `${ball.runs}Nb` : 'Nb',
        kind: 'extra',
        label: `No-ball, ${ball.runs} runs`,
      };
    case 'bye':
      return {
        text: `${ball.runs}b`,
        kind: 'extra',
        label: `${ball.runs} bye${ball.runs === 1 ? '' : 's'}`,
      };
    case 'legbye':
      return {
        text: `${ball.runs}lb`,
        kind: 'extra',
        label: `${ball.runs} leg bye${ball.runs === 1 ? '' : 's'}`,
      };
    default:
      break;
  }
  if (ball.runs === 4) return { text: '4', kind: 'four', label: 'Four' };
  if (ball.runs === 6) return { text: '6', kind: 'six', label: 'Six' };
  if (ball.runs === 0) return { text: '•', kind: 'dot', label: 'Dot ball' };
  return {
    text: String(ball.runs),
    kind: 'runs',
    label: `${ball.runs} run${ball.runs === 1 ? '' : 's'}`,
  };
}

/** Fallback text for the feed until (or if no) commentary arrives. */
export function describeBall(ball) {
  const who = ball.batter && ball.bowler ? `${ball.bowler} to ${ball.batter}, ` : '';
  return `${who}${ballChip(ball).label.toLowerCase()}.`;
}

/** What the screen reader hears when the score changes. */
export function scoreAnnouncement(score) {
  if (!score) return '';
  const base = `${score.battingTeam} ${score.runs} for ${score.wickets} after ${score.overs} overs.`;
  return score.target === null ? base : `${base} Need ${score.need} from ${score.ballsLeft} balls.`;
}
