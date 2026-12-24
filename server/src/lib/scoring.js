// Pure cricket scoring rules. No I/O, no mutation: every function returns new values.

export const BALLS_PER_OVER = 6;
export const BUCKETS = ['0-5', '6-10', '11+'];
export const EXTRA_TYPES = ['wide', 'noball', 'bye', 'legbye'];

export const POINTS_EXACT = 10;
export const POINTS_ADJACENT = 3;

/** A fresh innings. `target` is the runs needed to win (second innings only). */
export function createInnings({ maxOvers = 20, maxWickets = 10, target = null } = {}) {
  return {
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    over: 0, // 0-based index of the over in progress
    overLegalBalls: 0, // legal balls bowled in that over (0..6)
    overRuns: 0, // runs conceded in that over, extras included
    maxOvers,
    maxWickets,
    target,
    complete: false,
    endReason: null, // 'all_out' | 'overs_complete' | 'target_reached'
  };
}

/**
 * Apply one delivery.
 * outcome: { runs = 0, extra = null | 'wide' | 'noball' | 'bye' | 'legbye', wicket = false }
 *  - runs: runs run or hit on the delivery (off the bat, or byes/leg-byes).
 *  - wide / noball add a 1-run penalty on top of `runs` and are not legal balls.
 * Returns { state, ball } where ball holds the fields to store for the delivery.
 */
export function applyBall(state, outcome = {}) {
  const { runs = 0, extra = null, wicket = false } = outcome;

  if (state.complete) throw new Error('Innings is complete');
  if (!Number.isInteger(runs) || runs < 0 || runs > 7) throw new Error(`Invalid runs: ${runs}`);
  if (extra !== null && !EXTRA_TYPES.includes(extra)) throw new Error(`Invalid extra: ${extra}`);
  if (wicket && (extra === 'wide' || extra === 'noball')) {
    throw new Error(`A wicket cannot fall on a ${extra}`);
  }

  // The first delivery after a completed over starts the next over.
  const startsNewOver = state.overLegalBalls === BALLS_PER_OVER;
  const over = startsNewOver ? state.over + 1 : state.over;
  const prevOverLegal = startsNewOver ? 0 : state.overLegalBalls;
  const prevOverRuns = startsNewOver ? 0 : state.overRuns;

  const isLegal = extra !== 'wide' && extra !== 'noball';
  const penalty = isLegal ? 0 : 1;
  const totalRuns = runs + penalty;
  const extrasRuns = extra === null ? 0 : extra === 'noball' ? penalty : totalRuns;
  const batterRuns = extra === null || extra === 'noball' ? runs : 0;

  const next = {
    ...state,
    runs: state.runs + totalRuns,
    wickets: state.wickets + (wicket ? 1 : 0),
    legalBalls: state.legalBalls + (isLegal ? 1 : 0),
    over,
    overLegalBalls: prevOverLegal + (isLegal ? 1 : 0),
    overRuns: prevOverRuns + totalRuns,
  };

  const endReason = inningsEndReason(next);
  next.complete = endReason !== null;
  next.endReason = endReason;

  const ball = {
    over,
    ballInOver: next.overLegalBalls, // legal balls so far in this over, this one included
    label: `${over}.${next.overLegalBalls}`,
    isLegal,
    extra,
    runs: totalRuns,
    batterRuns,
    extrasRuns,
    wicket,
    scoreAfter: {
      runs: next.runs,
      wickets: next.wickets,
      overs: oversString(next.legalBalls),
    },
  };

  return { state: next, ball };
}

function inningsEndReason(s) {
  if (s.target !== null && s.runs >= s.target) return 'target_reached';
  if (s.wickets >= s.maxWickets) return 'all_out';
  if (s.legalBalls >= s.maxOvers * BALLS_PER_OVER) return 'overs_complete';
  return null;
}

/** True right after the 6th legal ball of the current over. */
export function isOverComplete(state) {
  return state.overLegalBalls === BALLS_PER_OVER;
}

/** 15 legal balls -> "2.3". */
export function oversString(legalBalls) {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

/** Runs per over, rounded to 2 decimals. 0 when no legal ball has been bowled. */
export function runRate(runs, legalBalls) {
  if (legalBalls === 0) return 0;
  return Math.round(((runs * BALLS_PER_OVER) / legalBalls) * 100) / 100;
}

/** Bucket for the runs scored in an over: 0-5, 6-10, 11+. */
export function bucketFor(runs) {
  if (!Number.isInteger(runs) || runs < 0) throw new Error(`Invalid runs: ${runs}`);
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/** 10 points for the exact bucket, 3 for an adjacent one, 0 otherwise. */
export function scorePrediction(predBucket, actualBucket) {
  const p = BUCKETS.indexOf(predBucket);
  const a = BUCKETS.indexOf(actualBucket);
  if (p === -1 || a === -1) throw new Error('Unknown bucket');
  const distance = Math.abs(p - a);
  if (distance === 0) return POINTS_EXACT;
  if (distance === 1) return POINTS_ADJACENT;
  return 0;
}
