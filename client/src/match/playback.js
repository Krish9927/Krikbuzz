// Plays the match one ball at a time. The server bowls a ball and says which clips show it
// ({ scenes: [{ type, ms }] }); here the result is held back until the delivery's clip shows it
// (RESULT_AT_MS), and the next ball waits until every clip of this one has ended. A clip may be
// fast-forwarded (scene.rate). A message may also bring an `overlay`: the clip of a break or of the
// toss, shown small while play goes on. No React here.

import { RESULT_AT_MS } from './clips.js';

/** How long a clip may overrun (slow start, buffering) before play moves on without it. */
export const CLIP_GRACE_MS = 1200;

/** Messages that give away a result: they wait for the ball they belong to. */
const SPOILERS = new Set([
  'cycle',
  'toss',
  'board',
  'leaderboard',
  'awards',
  'innings_summary',
  'archive',
]);

export const IDLE = { scene: null, overlay: null, holdFrom: null, match: null };

/**
 * deliver(msg): a message whose time has come. onChange(view): what to show now:
 *   scene: { key, type, kit, ms, loop, isBreak, startedAt, playEndsAt } or null between balls;
 *   overlay: { key, type, kit, ms, loop, text, startedAt } or null;
 *   holdFrom: balls with this seq or later are still secret (null = none);
 *   match: the match as it was before them.
 */
export function createPlayback({ deliver, onChange, isHidden = () => false }) {
  let queue = [];
  let job = null; // { msg, index, revealed, startedAt }
  let match = null; // as of the last delivered message
  let timer = null;
  let resultTimer = null; // by the clock: when there is no video to follow
  let overlays = []; // one is shown at a time, in the order they came
  let overlayTimer = null;

  /** The clips of a ball or of the toss. */
  const scenesOf = (msg) =>
    (((msg.type === 'ball' && !msg.replay) || msg.type === 'toss') && msg.scenes) || [];
  const keyOf = ({ msg, index }) => `${msg.ball?.seq ?? `toss${msg.match.cycle}`}:${index}`;

  function emit() {
    const secret = [...(job && !job.revealed ? [job.msg] : []), ...queue];
    const firstBall = secret.find((m) => m.type === 'ball');
    let scene = null;
    if (job) {
      const { type, kit, ms, loop = false, rate = 1 } = job.msg.scenes[job.index];
      const left = job.msg.scenes.slice(job.index).reduce((sum, s) => sum + s.ms, 0);
      scene = {
        key: keyOf(job),
        type,
        kit,
        ms,
        loop,
        rate,
        isBreak: job.index > 0,
        startedAt: job.startedAt,
        playEndsAt: job.startedAt + left,
      };
    }
    onChange({
      scene,
      overlay: overlays[0] ?? null,
      holdFrom: secret.length ? (firstBall?.ball.seq ?? Infinity) : null,
      match: secret.length ? match : null,
    });
  }

  function apply(msg, { quiet = false } = {}) {
    if (msg.match) match = msg.match;
    if (msg.overlay && !quiet) {
      const key = `${msg.overlay.type}:${msg.ball?.seq ?? msg.match.cycle}`;
      overlays.push({ ...msg.overlay, key });
      if (overlays.length === 1) startOverlay();
    }
    deliver(msg);
  }

  function startOverlay() {
    overlays[0] = { ...overlays[0], startedAt: Date.now() };
    overlayTimer = setTimeout(() => {
      overlays.shift();
      if (overlays.length) startOverlay();
      emit();
    }, overlays[0].ms);
  }

  function reveal(options) {
    if (job.revealed) return;
    job.revealed = true;
    apply(job.msg, options);
    // Points, awards and summaries of this ball come with it; a new match waits for the clips.
    while (queue.length && !['ball', 'cycle', 'toss'].includes(queue[0].type)) {
      apply(queue.shift(), options);
    }
  }

  /** How long into its clip this ball's result shows; Infinity = when the clip ends. */
  function resultAt() {
    if (job.index > 0) return Infinity;
    // The end of an innings turns the board to the next one, so the clip finishes first.
    const { scenes, overlay } = job.msg;
    if ([...scenes, overlay].some((s) => s?.type === 'inningsbreak')) return Infinity;
    return (RESULT_AT_MS[scenes[0].type] ?? Infinity) / (scenes[0].rate ?? 1);
  }

  function stopTimers() {
    clearTimeout(timer);
    clearTimeout(resultTimer);
  }

  function startScene(index) {
    job.index = index;
    job.startedAt = Date.now();
    stopTimers();
    timer = setTimeout(advance, job.msg.scenes[index].ms + CLIP_GRACE_MS);
  }

  function playNext() {
    stopTimers();
    job = null;
    while (queue.length && !scenesOf(queue[0]).length) apply(queue.shift());
    if (queue.length) {
      job = { msg: queue.shift(), revealed: false };
      startScene(0);
    }
  }

  function advance() {
    reveal();
    if (job.index + 1 < job.msg.scenes.length) startScene(job.index + 1);
    else playNext();
    emit();
  }

  /** Shows every result at once and stops playing; `quiet` also skips the overlays they bring. */
  function flush(options) {
    stopTimers();
    if (job) reveal(options);
    job = null;
    for (const msg of queue.splice(0)) apply(msg, options);
  }

  return {
    receive(msg) {
      if (msg.type === 'hello') flush({ quiet: true }); // (re)connected: start from what the server says
      const busy = job !== null;
      const isBall = msg.type === 'ball';
      const plays = isBall || msg.type === 'toss';
      const canWait = isBall || SPOILERS.has(msg.type);
      const resultOut = busy && job.revealed && queue.length === 0 && msg.type !== 'cycle';

      if (plays && isHidden()) {
        flush({ quiet: true }); // nobody is watching: browsers stop videos and slow timers in hidden tabs
        apply(msg, { quiet: true });
      } else if (!canWait || (busy && !plays && resultOut)) {
        apply(msg);
      } else if (!busy && !scenesOf(msg).length) {
        apply(msg);
      } else {
        queue.push(msg);
        // Two balls behind (the tab or network stalled): skip to the newest one.
        if (queue.filter((m) => m.type === 'ball').length > 1) {
          const newest = queue.findLastIndex((m) => m.type === 'ball');
          const later = queue.splice(newest);
          flush();
          queue = later;
        }
        if (!job) playNext();
      }
      emit();
    },
    /** The video of clip `key` has played for `ms`: the score follows the picture, however late it started. */
    progress(key, ms) {
      if (!job || key !== keyOf(job)) return;
      clearTimeout(timer);
      timer = setTimeout(advance, job.msg.scenes[job.index].ms - ms + CLIP_GRACE_MS);
      if (job.revealed || ms < resultAt()) return;
      reveal();
      emit();
    },
    /** The clip `key` reached its last frame. */
    ended(key) {
      if (job && key === keyOf(job)) advance();
    },
    /** The clip `key` cannot be shown as video: go by the clock, without the grace time. */
    useClock(key) {
      if (!job || key !== keyOf(job)) return;
      stopTimers();
      const since = Date.now() - job.startedAt;
      timer = setTimeout(advance, Math.max(0, job.msg.scenes[job.index].ms - since));
      if (job.revealed || resultAt() === Infinity) return;
      resultTimer = setTimeout(
        () => {
          reveal();
          emit();
        },
        Math.max(0, resultAt() - since),
      );
    },
    hide() {
      flush({ quiet: true });
      emit();
    },
    dispose() {
      stopTimers();
      clearTimeout(overlayTimer);
      job = null;
      queue = [];
      overlays = [];
    },
  };
}

/** The feed as the fan may see it now: balls still being played are left out. */
export function presentFeed(feed, view) {
  if (view.holdFrom === null) return feed;
  return {
    ...feed,
    balls: feed.balls.filter((b) => b.seq < view.holdFrom),
    match: view.match ?? feed.match,
  };
}
