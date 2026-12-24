// Plays the match one ball at a time. The server bowls a ball and says which clips show it
// ({ scenes: [{ type, ms }] }); here the result is held back until the delivery's clip has ended,
// and the next ball waits until every clip of this one has. No React here.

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

export const IDLE = { scene: null, holdFrom: null, match: null };

/**
 * deliver(msg): a message whose time has come. onChange(view): what to show now:
 *   scene: { key, type, kit, ms, loop, isBreak, startedAt, playEndsAt } or null between balls;
 *   holdFrom: balls with this seq or later are still secret (null = none);
 *   match: the match as it was before them.
 */
export function createPlayback({ deliver, onChange, isHidden = () => false }) {
  let queue = [];
  let job = null; // { msg, index, revealed, startedAt }
  let match = null; // as of the last delivered message
  let timer = null;

  /** The clips of a ball or of the toss. */
  const scenesOf = (msg) =>
    (((msg.type === 'ball' && !msg.replay) || msg.type === 'toss') && msg.scenes) || [];
  const keyOf = ({ msg, index }) => `${msg.ball?.seq ?? `toss${msg.match.cycle}`}:${index}`;

  function emit() {
    const secret = [...(job && !job.revealed ? [job.msg] : []), ...queue];
    const firstBall = secret.find((m) => m.type === 'ball');
    let scene = null;
    if (job) {
      const { type, kit, ms, loop = false } = job.msg.scenes[job.index];
      const left = job.msg.scenes.slice(job.index).reduce((sum, s) => sum + s.ms, 0);
      scene = {
        key: keyOf(job),
        type,
        kit,
        ms,
        loop,
        isBreak: job.index > 0,
        startedAt: job.startedAt,
        playEndsAt: job.startedAt + left,
      };
    }
    onChange({
      scene,
      holdFrom: secret.length ? (firstBall?.ball.seq ?? Infinity) : null,
      match: secret.length ? match : null,
    });
  }

  function apply(msg) {
    if (msg.match) match = msg.match;
    deliver(msg);
  }

  function reveal() {
    if (job.revealed) return;
    job.revealed = true;
    apply(job.msg);
    // Points, awards and summaries of this ball come with it; a new match waits for the clips.
    while (queue.length && !['ball', 'cycle', 'toss'].includes(queue[0].type)) {
      apply(queue.shift());
    }
  }

  function startScene(index) {
    job.index = index;
    job.startedAt = Date.now();
    clearTimeout(timer);
    timer = setTimeout(advance, job.msg.scenes[index].ms + CLIP_GRACE_MS);
  }

  function playNext() {
    clearTimeout(timer);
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

  /** Shows every result at once and stops playing. */
  function flush() {
    clearTimeout(timer);
    if (job) reveal();
    job = null;
    for (const msg of queue.splice(0)) apply(msg);
  }

  return {
    receive(msg) {
      if (msg.type === 'hello') flush(); // (re)connected: start from what the server says
      const busy = job !== null;
      const isBall = msg.type === 'ball';
      const plays = isBall || msg.type === 'toss';
      const canWait = isBall || SPOILERS.has(msg.type);
      const resultOut = busy && job.revealed && queue.length === 0 && msg.type !== 'cycle';

      if (plays && isHidden()) {
        flush(); // nobody is watching: browsers stop videos and slow timers in hidden tabs
        apply(msg);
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
    /** The clip `key` reached its last frame. */
    ended(key) {
      if (job && key === keyOf(job)) advance();
    },
    /** The clip `key` cannot be shown as video: go by the clock, without the grace time. */
    useClock(key) {
      if (!job || key !== keyOf(job)) return;
      clearTimeout(timer);
      const left = job.startedAt + job.msg.scenes[job.index].ms - Date.now();
      timer = setTimeout(advance, Math.max(0, left));
    },
    hide() {
      flush();
      emit();
    },
    dispose() {
      clearTimeout(timer);
      job = null;
      queue = [];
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
