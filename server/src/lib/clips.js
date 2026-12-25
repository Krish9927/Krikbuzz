import { createRng, seedFrom } from '../sim/rng.js';
import { isRainMatch } from '../sim/conditions.js';
import { kitOf } from './matches.js';

// Which animations a ball plays, and for how long. The server decides, so every fan sees the same
// thing and the simulator can wait for the clips before it bowls the next ball.

/**
 * Length in ms of each video in client/public/clips/<kit>/<type>.mp4, where the kit (red or
 * yellow) is the batting side's. A test compares these with the files, so replacing a video with
 * a longer one cannot silently bring the next ball too early.
 */
export const CLIP_MS = {
  dot: 4100,
  one: 4967,
  two: 5000,
  three: 5000,
  four: 4534,
  five: 5000,
  six: 4534,
  wide: 4534,
  noball: 4534,
  bye: 5000,
  legbye: 5000,
  wicket: 4534, // bowled
  caught: 5000,
  lbw: 4767,
  runout: 5000,
  stumped: 4867,
  hattrick: 4534, // shows the wicket too, so it replaces the wicket clip
  drinks: 5000,
  rain: 5000,
  inningsbreak: 5000,
  batwin: 5000,
  bowlwin: 5000,
};

/** Length of toss-red.mp4 and toss-yellow.mp4, named after the side that wins the toss. */
export const TOSS_CLIP_MS = 5000;

/** Breathing space after the last clip, which also absorbs network delay. */
export const CLIP_GAP_MS = 600;

const BALLS_PER_OVER = 6;
const RUN_CLIPS = ['dot', 'one', 'two', 'three', 'four', 'five', 'six'];

/** Drinks come after these overs (1-based) of an innings. */
export const DRINKS_AFTER = [6, 16];
/** How long rain stops play: its clip repeats until then. */
export const RAIN_MS = 10_000;
/** Rain comes after one of these overs (1-based) of the first innings, before a side can be out. */
const RAIN_AFTER = [2, 3, 4, 5, 7, 8];

/** A repeatable number in [0, 1) that leaves the simulator's own random sequence alone. */
const roll = (key) => createRng(seedFrom(key)).next();

/** How the batter got out: 'bowled' | 'caught' | 'lbw' | 'runout' | 'stumped'. */
export function pickDismissal({ cycle, seq, bowlType = null }) {
  const r = roll(`dismissal:${cycle}:${seq}`) * 100;
  if (r < 55) return 'caught';
  if (r < 75) return 'bowled';
  if (r < 87) return 'lbw';
  if (r < 95) return 'runout';
  return bowlType === 'spin' ? 'stumped' : 'caught'; // keepers stand up to the spinners
}

/** The clip of the delivery itself. */
export function deliveryClip(ball) {
  if (ball.wicket) {
    if (ball.events?.includes('hattrick')) return 'hattrick';
    return !ball.dismissal || ball.dismissal === 'bowled' ? 'wicket' : ball.dismissal;
  }
  if (ball.extra) return ball.extra;
  return RUN_CLIPS[ball.runs] ?? 'six';
}

/** The over (1-based) of the first innings after which it rains in this match, or null. */
export function rainOver(match) {
  if (!isRainMatch(match.cycle)) return null;
  return RAIN_AFTER[Math.floor(roll(`rain:${match._id}:${match.cycle}`) * RAIN_AFTER.length)];
}

const clip = (type) => ({ type, ms: CLIP_MS[type] });

/** What follows the delivery: a win, the innings break, rain, drinks, the over break, or null. */
function breakScene({ ball, state, match, overBreakMs }) {
  if (state.complete) {
    if (match.status !== 'completed') return clip('inningsbreak');
    if (state.runs >= state.target) return clip('batwin');
    return state.runs === state.target - 1 ? null : clip('bowlwin'); // a tie has no winner
  }
  if (!ball.isLegal || ball.ballInOver !== BALLS_PER_OVER) return null;
  const overs = ball.over + 1;
  if (ball.innings === 1 && overs === rainOver(match)) {
    return { type: 'rain', ms: RAIN_MS, loop: true };
  }
  if (DRINKS_AFTER.includes(overs)) return clip('drinks');
  return overBreakMs > 0 ? { type: 'overbreak', ms: overBreakMs } : null; // no video: just the board
}

/**
 * The scenes for one stored ball, in playing order: [{ type, ms, kit, loop? }]. The first is
 * always the delivery. `state` is the innings after the ball, `match` the match after it.
 */
export function scenesFor({ ball, state, match, overBreakMs = 0 }) {
  const kit = kitOf(match, match.teams[ball.innings - 1]); // the batting side's
  return [clip(deliveryClip(ball)), breakScene({ ball, state, match, overBreakMs })]
    .filter(Boolean)
    .map((scene) => ({ ...scene, kit }));
}

/** Between the end of a fast-forwarded clip and the next ball. */
export const FAST_GAP_MS = 200;

/**
 * The same for play that never stops (BALL_GAP_MS): { scenes, overlay }. The delivery's video is
 * fast-forwarded (`rate`) to end within `clipMs`. A break holds nothing up: its video is the
 * `overlay`, shown small over the balls that follow. There is no plain over break.
 */
export function fastScenes({ ball, state, match, clipMs }) {
  const [delivery, pause = null] = scenesFor({ ball, state, match });
  const ms = Math.min(delivery.ms, clipMs);
  const won = pause && match.status === 'completed';
  return {
    scenes: [{ ...delivery, ms, rate: delivery.ms / ms }],
    overlay: won ? { ...pause, text: match.result } : pause,
  };
}

/** How long the clips take, the gap after them included. */
export const playTime = (scenes) => scenes.reduce((sum, s) => sum + s.ms, CLIP_GAP_MS);
