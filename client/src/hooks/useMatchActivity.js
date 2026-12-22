import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import { overKey, pointsFor } from '../match/score.js';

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
  picks: {}, // overKey -> { bucket, status: 'saved' | 'locked' | 'duplicate' }
  toast: null, // result of a scored over I predicted
  summaries: [], // innings summaries of the current cycle, innings 1 first
  archives: [], // finished cycles ("previous matches"), newest first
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
  useEffect(() => {
    picksRef.current = current.picks;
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

  const onMessage = useCallback(
    (msg) => {
      switch (msg.type) {
        case 'live':
          loadBoard();
          loadChat();
          loadSummaries();
          loadArchives();
          break;
        case 'innings_summary':
          update((s) => ({ ...s, summaries: mergeSummaries(s.summaries, [msg.summary]) }));
          break;
        case 'cycle':
          // A new match: last cycle's cards go, and the board (per cycle) starts from zero. The
          // version bump stops an older board fetch from bringing the old totals back.
          boardVersion.current += 1;
          update((s) => ({ ...s, summaries: [], board: [], boardError: null }));
          break;
        case 'archive':
          update((s) => ({ ...s, archives: mergeArchives(s.archives, [msg.archive]) }));
          break;
        case 'chat':
          update((s) => ({ ...s, chat: mergeChat(s.chat ?? [], [msg.message]) }));
          break;
        case 'leaderboard': {
          boardVersion.current += 1;
          const pick = picksRef.current[overKey(msg.over)];
          const toast = pick?.bucket
            ? {
                ...msg.over,
                bucket: pick.bucket,
                points: pointsFor(pick.bucket, msg.over.actualBucket),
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
    [loadBoard, loadChat, loadSummaries, loadArchives, update],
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

  /** Predicts `bucket` for `target` ({ cycle, innings, over }). Throws ApiError except for 409. */
  const predict = useCallback(
    async (target, bucket) => {
      const key = overKey(target);
      const setPick = (pick) => update((s) => ({ ...s, picks: { ...s.picks, [key]: pick } }));
      try {
        await api(`/api/matches/${matchId}/predictions`, {
          method: 'POST',
          body: { innings: target.innings, over: target.over, bucket },
          token,
        });
        setPick({ bucket, status: 'saved' });
      } catch (err) {
        if (err.status === 409 && err.code === 'DUPLICATE')
          setPick({ bucket: null, status: 'duplicate' });
        else if (err.status === 409) setPick({ bucket: null, status: 'locked' });
        else throw err;
      }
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
    toast: current.toast,
    summaries: current.summaries,
    archives: current.archives,
    dismissToast,
    onMessage,
  };
}
