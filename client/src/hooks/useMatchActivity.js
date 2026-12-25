import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { overKey, pointsFor } from '../match/score.js';
import { marketPoints } from '../match/markets.js';
import { TOSS_POINTS } from '../match/toss.js';

const CHAT_KEEP = 100;

/** Adds messages, skipping ids we already have, oldest first, at most CHAT_KEEP. */
function mergeChat(current, incoming) {
  const seen = new Set(current.map((m) => m.id));
  const added = incoming.filter((m) => !seen.has(m.id));
  if (added.length === 0) return current;
  return [...current, ...added]
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .slice(-CHAT_KEEP);
}

const emptyActivity = (key) => ({
  key,
  board: null, // leaderboard rows, null until loaded
  boardError: null,
  chat: null, // messages oldest first, null until loaded
  chatError: null,
  // overKey -> { bucket, markets: { wicket: 'yes', ... }, status, duplicate }
  //   status: 'saved' | 'locked' | 'duplicate'; duplicate: the pick the server said was made
  picks: {},
  tossPick: null, // { cycle, team }: my call of the toss
  toast: null, // result of a scored over I predicted, or of the toss
  summaries: [], // innings summaries of the current cycle, innings 1 first
  archives: [], // finished cycles ("previous matches"), newest first
  awards: null, // { cycle, awards: [top 3] } of the latest finished match, null until loaded
});

const ARCHIVES_KEEP = 5;

/** Adds or replaces archives by cycle, newest first, at most ARCHIVES_KEEP. */
function mergeArchives(current, incoming) {
  const byCycle = new Map(current.map((a) => [a.cycle, a]));
  for (const a of incoming) byCycle.set(a.cycle, a);
  return [...byCycle.values()].sort((a, b) => b.cycle - a.cycle).slice(0, ARCHIVES_KEEP);
}

/** Adds or replaces a summary (one per cycle + innings); drops other cycles' summaries. */
function mergeSummaries(current, incoming) {
  const cycle = Math.max(...incoming.map((s) => s.cycle), ...current.map((s) => s.cycle));
  const byInnings = new Map(current.filter((s) => s.cycle === cycle).map((s) => [s.innings, s]));
  for (const s of incoming) if (s.cycle === cycle) byInnings.set(s.innings, s);
  return [...byInnings.values()].sort((a, b) => a.innings - b.innings);
}

/**
 * Everything on the match page besides the ball feed: leaderboard, chat and my predictions.
 *
 * Feed it every socket message through onMessage. On each 'live' (first connect and every
 * reconnect) it reloads the leaderboard and chat history, so events missed while offline are
 * filled in; 'leaderboard' and 'chat' events then keep them current.
 */
export function useMatchActivity(matchId, token) {
  const [state, setState] = useState(() => emptyActivity(matchId));
  const update = useCallback(
    (fn) => setState((s) => fn(s.key === matchId ? s : emptyActivity(matchId))),
    [matchId],
  );
  const current = state.key === matchId ? state : emptyActivity(matchId);

  // Read by onMessage (an event handler) to work out the result toast.
  const picksRef = useRef(current.picks);
  const tossRef = useRef(current.tossPick);
  useEffect(() => {
    picksRef.current = current.picks;
    tossRef.current = current.tossPick;
  });
  // Bumped by every leaderboard event, so an older fetch cannot overwrite a newer event.
  const boardVersion = useRef(0);

  const loadBoard = useCallback(() => {
    const version = ++boardVersion.current;
    api(`/api/matches/${matchId}/leaderboard`)
      .then(({ leaderboard }) => {
        if (boardVersion.current === version) {
          update((s) => ({ ...s, board: leaderboard, boardError: null }));
        }
      })
      .catch((err) => update((s) => ({ ...s, boardError: err.message })));
  }, [matchId, update]);

  const loadChat = useCallback(() => {
    api(`/api/matches/${matchId}/chat`)
      .then(({ messages }) =>
        update((s) => ({ ...s, chat: mergeChat(s.chat ?? [], messages), chatError: null })),
      )
      .catch((err) => update((s) => ({ ...s, chatError: err.message })));
  }, [matchId, update]);

  const loadSummaries = useCallback(() => {
    api(`/api/matches/${matchId}/summaries`)
      // The server's list is the current cycle's (a summary is stored before it is broadcast),
      // so it replaces ours.
      .then(({ summaries }) => update((s) => ({ ...s, summaries })))
      .catch(() => {}); // optional extra: the match page works without it
  }, [matchId, update]);

  const loadArchives = useCallback(() => {
    api(`/api/matches/${matchId}/archives`)
      .then(({ archives }) =>
        update((s) => ({ ...s, archives: mergeArchives(s.archives, archives) })),
      )
      .catch(() => {}); // optional extra, like the summaries
  }, [matchId, update]);

  const loadAwards = useCallback(() => {
    api(`/api/matches/${matchId}/awards`)
      .then((data) => update((s) => ({ ...s, awards: data })))
      .catch(() => {}); // optional extra
  }, [matchId, update]);

  /** Tells a fan how their call of this match's toss went. */
  const tossToast = useCallback(
    ({ cycle, toss }) => {
      const pick = tossRef.current;
      if (toss?.status !== 'done' || pick?.cycle !== cycle) return;
      const points = pick.team === toss.winner ? TOSS_POINTS : 0;
      update((s) => ({
        ...s,
        toast: { toss: true, winner: toss.winner, team: pick.team, points, at: Date.now() },
      }));
    },
    [update],
  );

  const onMessage = useCallback(
    (msg) => {
      switch (msg.type) {
        case 'live':
          loadBoard();
          loadChat();
          loadSummaries();
          loadArchives();
          loadAwards();
          break;
        case 'awards':
          update((s) => ({ ...s, awards: { cycle: msg.cycle, awards: msg.awards } }));
          break;
        case 'innings_summary':
          update((s) => ({ ...s, summaries: mergeSummaries(s.summaries, [msg.summary]) }));
          break;
        case 'cycle':
          // A new match: the board (per cycle) starts from zero. The version bump stops an older
          // board fetch from bringing the old totals back. The last match's summaries stay until
          // the new one has its own: the final one is written while the new match is on already.
          boardVersion.current += 1;
          update((s) => ({ ...s, board: [], boardError: null }));
          if (msg.match) tossToast(msg.match);
          break;
        case 'archive':
          update((s) => ({ ...s, archives: mergeArchives(s.archives, [msg.archive]) }));
          break;
        case 'chat':
          update((s) => ({ ...s, chat: mergeChat(s.chat ?? [], [msg.message]) }));
          break;
        case 'toss':
          tossToast(msg.match);
          break;
        case 'board': // points for the toss
          boardVersion.current += 1;
          update((s) => ({ ...s, board: msg.leaderboard, boardError: null }));
          break;
        case 'leaderboard': {
          boardVersion.current += 1;
          const pick = picksRef.current[overKey(msg.over)];
          const markets = pick?.markets ?? {};
          const breakdown = marketPoints(markets, msg.over.results ?? {});
          if (pick?.bucket) breakdown.runs = pointsFor(pick.bucket, msg.over.actualBucket);
          const toast =
            Object.keys(breakdown).length > 0
              ? {
                  ...msg.over,
                  bucket: pick.bucket ?? null,
                  markets,
                  breakdown,
                  points: Object.values(breakdown).reduce((a, b) => a + b, 0),
                  at: Date.now(),
                }
              : null;
          update((s) => ({
            ...s,
            board: msg.leaderboard,
            boardError: null,
            toast: toast ?? s.toast,
          }));
          break;
        }
        default:
          break;
      }
    },
    [loadBoard, loadChat, loadSummaries, loadArchives, loadAwards, tossToast, update],
  );

  /** Posts a chat message; throws ApiError (429, 422, 400, 401...) for the composer to show. */
  const sendChat = useCallback(
    async (text) => {
      const { message } = await api(`/api/matches/${matchId}/chat`, {
        method: 'POST',
        body: { text },
        token,
      });
      update((s) => ({ ...s, chat: mergeChat(s.chat ?? [], [message]) }));
    },
    [matchId, token, update],
  );

  /**
   * Makes one pick for `target` ({ cycle, innings, over }): a runs range ('6-10', or
   * { bucket }) or a market ({ market: 'wicket', option: 'yes' }). Picks for the same over add
   * up. Throws ApiError except for 409 (the over started, or that pick was already made).
   */
  const predict = useCallback(
    async (target, choice) => {
      const {
        bucket = null,
        market = null,
        option = null,
      } = typeof choice === 'string' ? { bucket: choice } : choice;
      const key = overKey(target);
      const merge = (change) =>
        update((s) => {
          const prev = s.picks[key] ?? { bucket: null, markets: {}, status: 'saved' };
          return { ...s, picks: { ...s.picks, [key]: change(prev) } };
        });
      try {
        await api(`/api/matches/${matchId}/predictions`, {
          method: 'POST',
          body: {
            innings: target.innings,
            over: target.over,
            ...(bucket ? { bucket } : { picks: { [market]: option } }),
          },
          token,
        });
        merge((p) => ({
          ...p,
          status: 'saved',
          duplicate: null,
          ...(bucket ? { bucket } : { markets: { ...p.markets, [market]: option } }),
        }));
      } catch (err) {
        if (err.status === 409 && err.code === 'DUPLICATE') {
          merge((p) => ({ ...p, status: 'duplicate', duplicate: bucket ? 'runs' : market }));
        } else if (err.status === 409) merge((p) => ({ ...p, status: 'locked' }));
        else throw err;
      }
    },
    [matchId, token, update],
  );

  /** Calls the toss of match `cycle`, or switches the call. Throws ApiError. */
  const pickToss = useCallback(
    async (team, cycle) => {
      await api(`/api/matches/${matchId}/toss`, { method: 'POST', body: { team }, token });
      update((s) => ({ ...s, tossPick: { cycle, team } }));
    },
    [matchId, token, update],
  );

  const dismissToast = useCallback(() => update((s) => ({ ...s, toast: null })), [update]);

  return {
    board: current.board,
    boardError: current.boardError,
    reloadBoard: loadBoard,
    chat: current.chat,
    chatError: current.chatError,
    reloadChat: loadChat,
    sendChat,
    picks: current.picks,
    predict,
    tossPick: current.tossPick,
    pickToss,
    toast: current.toast,
    summaries: current.summaries,
    archives: current.archives,
    awards: current.awards,
    dismissToast,
    onMessage,
  };
}
