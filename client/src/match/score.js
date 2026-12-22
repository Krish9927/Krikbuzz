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

/** True when the over's last legal ball has been bowled. */
export const overComplete = (balls) => {
  const last = balls.at(-1);
  return Boolean(last?.isLegal && last.ballInOver === 6);
};

/**
 * Overs of the innings in progress, newest first: [{ over, balls, runs, bowler, complete }].
 * `extra` holds older balls fetched on demand; duplicates (same seq) are dropped.
 */
export function recentOvers(match, balls, extra = []) {
  const latest = latestBallOfInnings(match, balls);
  if (!latest) return [];
  const bySeq = new Map();
  for (const b of [...extra, ...balls]) {
    if (b.cycle === latest.cycle && b.innings === latest.innings) bySeq.set(b.seq, b);
  }
  const groups = new Map();
  for (const b of [...bySeq.values()].sort((x, y) => x.seq - y.seq)) {
    if (!groups.has(b.over)) groups.set(b.over, []);
    groups.get(b.over).push(b);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => b - a)
    .map(([over, list]) => ({
      over,
      balls: list,
      runs: list.reduce((sum, b) => sum + b.runs, 0),
      bowler: list.at(-1).bowler ?? null,
      complete: overComplete(list),
    }));
}

/**
 * Balls grouped by over (across innings and cycles), newest over first and newest ball first
 * inside each: [{ key, cycle, innings, over, balls }]. Duplicates (same seq) are dropped.
 */
export function feedOvers(balls) {
  const bySeq = new Map(balls.map((b) => [b.seq, b]));
  const groups = new Map();
  for (const b of [...bySeq.values()].sort((x, y) => y.seq - x.seq)) {
    const key = `${b.cycle}:${b.innings}:${b.over}`;
    if (!groups.has(key)) {
      groups.set(key, { key, cycle: b.cycle, innings: b.innings, over: b.over, balls: [] });
    }
    groups.get(key).balls.push(b);
  }
  return [...groups.values()];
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

// ---- Predictions -------------------------------------------------------------------
// Same rules as the server (server/src/lib/scoring.js): buckets of over runs, extras included.

export const BUCKETS = ['0-5', '6-10', '11+'];
export const POINTS_EXACT = 10;
export const POINTS_ADJACENT = 3;

/** 10 for the right bucket, 3 for the one next to it, 0 otherwise. */
export function pointsFor(picked, actual) {
  const distance = Math.abs(BUCKETS.indexOf(picked) - BUCKETS.indexOf(actual));
  if (distance === 0) return POINTS_EXACT;
  return distance === 1 ? POINTS_ADJACENT : 0;
}

/** Identifies one over of one cycle: "cycle:innings:over" (innings 1-based, over 0-based). */
export const overKey = ({ cycle, innings, over }) => `${cycle}:${innings}:${over}`;

/**
 * The over a fan can predict now: the one after the latest ball's over (or the first over
 * when the innings has no ball yet). null when the match is over or the innings is in its
 * last over. Returns { cycle, innings, over }.
 */
export function nextOverToPredict(match, balls) {
  if (!match || match.status === 'completed') return null;
  const latest = latestBallOfInnings(match, balls);
  const legal = match.innings[match.currentInnings].state.legalBalls ?? 0;
  const over = latest ? latest.over + 1 : Math.floor((legal + 5) / 6);
  if (over >= match.maxOvers) return null;
  return { cycle: match.cycle, innings: match.currentInnings + 1, over };
}

/** The over in progress (has balls), or null. */
export function overInProgress(match, balls) {
  const latest = latestBallOfInnings(match, balls);
  return latest ? { cycle: latest.cycle, innings: latest.innings, over: latest.over } : null;
}

/** Code points, so an emoji counts as one character (as the server counts). */
export const charCount = (text) => [...text].length;
