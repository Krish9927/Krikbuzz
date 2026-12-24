import { useEffect, useRef, useState } from 'react';
import { wsUrl } from '../config.js';
import { stampToss } from '../match/toss.js';

/** Close codes the server uses for requests that will never succeed: don't reconnect. */
export const PERMANENT_CLOSE_CODES = new Set([4400, 4401, 4404]);

/**
 * Exponential backoff with jitter: the cap doubles each attempt (base, 2x, 4x ... up to max)
 * and the delay is a random value between half the cap and the cap, so many clients that
 * lost the server at the same moment do not all come back at the same moment.
 */
export function backoffDelay(attempt, { baseMs = 500, maxMs = 15_000, random = Math.random } = {}) {
  const cap = Math.min(maxMs, baseMs * 2 ** attempt);
  return Math.round(cap / 2 + (random() * cap) / 2);
}

const emptyFeed = (key) => ({
  key,
  status: 'connecting',
  match: null,
  balls: [],
  lastSeq: 0,
  error: null,
  caughtUp: null,
});

/**
 * Live feed for one match over /ws?matchId=<id>&since=<lastSeq>.
 *
 * - Balls are deduplicated by seq; the highest seq seen lives in a ref (no re-render needed),
 *   and every reconnect asks for since=<that seq>, so nothing is missed or repeated.
 * - On an unexpected close it reconnects with exponential backoff and jitter.
 * - status: 'connecting' | 'live' | 'reconnecting' | 'error'
 * - caughtUp: { count, at } after a dropped connection comes back live having replayed `count`
 *   missed balls (not set for the history loaded on the first connect).
 *
 * Options: initialSince (where the first connect starts), token, maxBalls (kept in memory), onMessage
 * (every server message, for features like chat), and test hooks WebSocketImpl, url, random,
 * baseMs, maxMs.
 */
export function useMatchSocket(matchId, options = {}) {
  const {
    initialSince = 0,
    token,
    maxBalls = 300,
    onMessage,
    WebSocketImpl = globalThis.WebSocket,
    url,
    random,
    baseMs,
    maxMs,
  } = options;

  // State is tagged with the feed it belongs to, so switching match (or since) shows an empty
  // feed straight away without resetting state inside the effect.
  const feedKey = matchId ? `${matchId}|${initialSince}|${token ?? ''}` : null;
  const [state, setState] = useState(() => emptyFeed(feedKey));
  // Highest seq received. A ref: it changes on every ball but needs no re-render of its own,
  // and the reconnect code reads it to ask for since=<lastSeq>.
  const lastSeqRef = useRef(initialSince);
  const onMessageRef = useRef(onMessage);
  const backoffRef = useRef({ random, baseMs, maxMs });

  useEffect(() => {
    onMessageRef.current = onMessage;
    backoffRef.current = { random, baseMs, maxMs };
  });

  useEffect(() => {
    if (!matchId) return undefined;
    let ws = null;
    let timer = null;
    let attempt = 0;
    let disposed = false;
    let dropped = false; // has this feed lost its connection at least once?
    let replayed = 0; // missed balls replayed on the current connection
    let lastCycle = null; // cycle of the newest ball received
    let resyncedAt = null; // lastSeq we already reconnected from to fill a gap (only once)
    lastSeqRef.current = initialSince;

    /** Updates this feed's state, starting fresh if the stored state is for another feed. */
    const update = (fn) => setState((s) => fn(s.key === feedKey ? s : emptyFeed(feedKey)));

    const handle = (msg) => {
      switch (msg.type) {
        case 'hello':
        case 'cycle':
        case 'toss':
          update((s) => ({ ...s, match: msg.match ?? s.match }));
          break;
        case 'ball': {
          const { seq, cycle } = msg.ball;
          if (seq <= lastSeqRef.current) break; // dedupe: already have it
          // Seqs have no holes within a cycle. A jump is expected only at the start of a cycle
          // (older cycles may have been deleted by retention). A jump inside our cycle means
          // balls were missed: reconnect from lastSeq once, and the server resends them.
          const jump = seq > lastSeqRef.current + 1 && lastSeqRef.current > 0;
          if (jump && Number.isInteger(cycle) && cycle === lastCycle) {
            if (resyncedAt !== lastSeqRef.current) {
              resyncedAt = lastSeqRef.current;
              resync();
              return;
            }
          }
          lastSeqRef.current = seq;
          if (Number.isInteger(cycle)) lastCycle = cycle;
          if (msg.replay) replayed += 1;
          update((s) => ({
            ...s,
            balls: [...s.balls, msg.ball].slice(-maxBalls),
            match: msg.match ?? s.match,
            lastSeq: seq,
          }));
          break;
        }
        case 'live':
          attempt = 0; // healthy again: next outage starts from the base delay
          {
            const missed = dropped ? replayed : 0;
            update((s) => ({
              ...s,
              status: 'live',
              error: null,
              caughtUp: missed > 0 ? { count: missed, at: Date.now() } : s.caughtUp,
            }));
          }
          break;
        case 'commentary':
          // Attach to the ball with that seq; a ball we don't hold (yet) just ignores it.
          update((s) => ({
            ...s,
            balls: s.balls.map((b) =>
              b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b,
            ),
          }));
          break;
        case 'error':
          update((s) => ({ ...s, error: msg.message }));
          break;
        default:
          break;
      }
      onMessageRef.current?.(msg);
    };

    /** Drops the current socket and reconnects from lastSeq, like after an unexpected close. */
    const resync = () => {
      const old = ws;
      old.onmessage = null;
      old.onclose = null;
      old.close();
      dropped = true;
      update((s) => ({ ...s, status: 'reconnecting' }));
      const delay = backoffDelay(attempt, backoffRef.current);
      attempt += 1;
      timer = setTimeout(connect, delay);
    };

    const connect = () => {
      replayed = 0;
      const params = new URLSearchParams({ matchId, since: String(lastSeqRef.current) });
      if (token) params.set('token', token);
      ws = new WebSocketImpl(`${url ?? wsUrl()}?${params}`);
      ws.onmessage = (event) => {
        let msg;
        try {
          msg = stampToss(JSON.parse(event.data));
        } catch {
          return;
        }
        handle(msg);
      };
      ws.onclose = (event) => {
        if (disposed) return;
        if (PERMANENT_CLOSE_CODES.has(event.code)) {
          update((s) => ({
            ...s,
            status: 'error',
            error: s.error ?? (event.reason || 'Connection refused'),
          }));
          return;
        }
        dropped = true;
        const delay = backoffDelay(attempt, backoffRef.current);
        attempt += 1;
        update((s) => ({ ...s, status: 'reconnecting' }));
        timer = setTimeout(connect, delay);
      };
    };

    connect();
    return () => {
      disposed = true;
      clearTimeout(timer);
      ws?.close();
    };
  }, [feedKey, matchId, initialSince, token, url, WebSocketImpl, maxBalls]);

  const current = state.key === feedKey ? state : emptyFeed(feedKey);
  return {
    status: current.status,
    match: current.match,
    balls: current.balls,
    error: current.error,
    caughtUp: current.caughtUp,
    lastSeq: matchId ? Math.max(current.lastSeq, initialSince) : 0,
  };
}
