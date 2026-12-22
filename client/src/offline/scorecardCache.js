// The latest scorecard of each match, kept on this device so the match page can still show it
// when the network is gone. The service worker caches the app shell and API responses; the live
// feed arrives over a WebSocket, which no service worker can cache, so the page saves it here.

/** Balls kept per match: enough for the feed, this over and the scoreboard. */
export const CACHED_BALLS = 60;

const key = (matchId) => `krikbuzz:scorecard:${matchId}`;

/** Saves { match, balls } for matchId with the time it was saved. Never throws (storage full, private mode). */
export function saveScorecard(
  matchId,
  { match, balls },
  { storage = localStorage, now = Date.now() } = {},
) {
  if (!matchId || !match) return false;
  try {
    const data = { match, balls: (balls ?? []).slice(-CACHED_BALLS), savedAt: now };
    storage.setItem(key(matchId), JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/** The saved { match, balls, savedAt } for matchId, or null when there is none or it is unreadable. */
export function loadScorecard(matchId, { storage = localStorage } = {}) {
  if (!matchId) return null;
  try {
    const data = JSON.parse(storage.getItem(key(matchId)));
    if (!data?.match || !Array.isArray(data.balls) || !Number.isFinite(data.savedAt)) return null;
    return data;
  } catch {
    return null;
  }
}

/** "14:32" for a time today, "21 Dec, 14:32" for an older one. */
export function formatUpdated(savedAt, { now = Date.now(), locale } = {}) {
  const at = new Date(savedAt);
  const time = at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  if (at.toDateString() === new Date(now).toDateString()) return time;
  return `${at.toLocaleDateString(locale, { day: 'numeric', month: 'short' })}, ${time}`;
}
