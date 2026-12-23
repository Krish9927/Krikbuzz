// Match alerts: wickets, hat-tricks, fifties, hundreds, sixes and fours. The server tags each
// ball with its events (ball.events). They are system notifications, only for a fan who is away
// from the page (tab hidden, or the window not focused).
// Everything browser-specific is passed in (win), so the rules are easy to test.

export const PREF_KEY = 'krikbuzz:matchAlerts';
/** The old wicket-only setting: 'on' | 'off'. Read once so a fan who turned it on stays on. */
export const LEGACY_PREF_KEY = 'krikbuzz:wicketAlerts';
const ICON = '/icons/icon-192.png';

/** Alert kinds, most important first (a ball with several gives the first one). */
export const ALERT_TYPES = [
  { type: 'wicket', label: 'Wickets', emoji: '☝️' },
  { type: 'hattrick', label: 'Hat-tricks', emoji: '🎩' },
  { type: 'hundred', label: 'Hundreds', emoji: '💯' },
  { type: 'fifty', label: 'Fifties', emoji: '🏏' },
  { type: 'six', label: 'Sixes', emoji: '6️⃣' },
  { type: 'four', label: 'Fours', emoji: '4️⃣' },
];
const RANK = ALERT_TYPES.map((t) => t.type);

export const defaultPrefs = () => ({
  on: false,
  events: Object.fromEntries(RANK.map((t) => [t, true])),
});

/** 'unsupported' | 'default' | 'granted' | 'denied' */
export function notificationSupport(win = globalThis) {
  if (typeof win.Notification !== 'function') return 'unsupported';
  return win.Notification.permission ?? 'default';
}

/** Asks for permission (only from a click) and returns the answer. */
export async function requestNotificationPermission(win = globalThis) {
  if (notificationSupport(win) === 'unsupported') return 'unsupported';
  try {
    return await win.Notification.requestPermission();
  } catch {
    return 'denied';
  }
}

/** The ball's events: the server's list, or (older cached balls) wicket, four and six. */
export function eventsOf(ball) {
  if (Array.isArray(ball?.events)) return ball.events;
  const out = [];
  if (ball?.wicket) out.push('wicket');
  const offBat = ball?.extra === null || ball?.extra === 'noball';
  if (offBat && ball.batterRuns === 6) out.push('six');
  if (offBat && ball.batterRuns === 4) out.push('four');
  return out;
}

/**
 * The alert for this socket message, or null: only a new ball (not one replayed after a
 * reconnect), only with alerts on, and only for an event the fan picked.
 */
export function pickAlert(msg, prefs) {
  if (!prefs?.on || msg?.type !== 'ball' || msg.replay || !msg.ball) return null;
  const wanted = eventsOf(msg.ball).filter((e) => prefs.events?.[e] !== false && RANK.includes(e));
  if (!wanted.length) return null;
  return wanted.sort((a, b) => RANK.indexOf(a) - RANK.indexOf(b))[0];
}

/** Away from the page: a system notification is worth sending. */
export function isAway(win = globalThis) {
  const doc = win.document;
  if (!doc) return true;
  if (doc.visibilityState === 'hidden') return true;
  return typeof doc.hasFocus === 'function' ? !doc.hasFocus() : false;
}

/** { type, emoji, title, body, tag } for one event on a ball. `match` is the summary, if known. */
export function alertContent(type, ball, match) {
  const side = match?.innings?.[ball.innings - 1]?.battingTeam;
  const s = ball.scoreAfter;
  const score = s ? `${s.runs}/${s.wickets} (${s.overs} ov)` : '';
  const sideScore = [side, score].filter(Boolean).join(' ');
  const batter = ball.batter ?? 'The batter';
  const bowler = ball.bowler;
  const runs = ball.batterScore ? `${ball.batterScore.runs} off ${ball.batterScore.balls}` : null;
  const at = (...parts) => [...parts, match?.title].filter(Boolean).join(' · ');

  let title;
  let body;
  if (type === 'wicket') {
    title = `Wicket! ${sideScore}`.trim();
    const out = ball.batter ? `${ball.batter} out` : 'Wicket';
    body = at(bowler ? `${out} (${bowler} bowling)` : out);
  } else if (type === 'hattrick') {
    title = `Hat-trick! ${bowler ?? 'The bowler'} takes three in a row`;
    body = at(ball.batter && `${ball.batter} is the third victim`, sideScore);
  } else if (type === 'hundred' || type === 'fifty') {
    title = `${type === 'hundred' ? 'Hundred' : 'Fifty'} for ${batter}!`;
    body = at(runs, sideScore);
  } else if (type === 'six' || type === 'four') {
    title = `${type === 'six' ? 'SIX' : 'FOUR'}! ${batter}`;
    body = at(bowler && `off ${bowler}`, sideScore);
  } else {
    return null;
  }
  return {
    type,
    emoji: ALERT_TYPES.find((t) => t.type === type)?.emoji ?? '',
    title,
    body,
    // One notification per ball, even if two tabs of the match are open.
    tag: `${type}-${match?.id ?? 'match'}-${ball.cycle ?? 0}-${ball.seq}`,
  };
}

/** Shown without a service worker: only the page itself can close these. */
const pageNotifications = new Set();

/** Closes every alert still on the screen or in the notification centre. */
export async function closeNotifications(win = globalThis) {
  pageNotifications.forEach((n) => n.close());
  pageNotifications.clear();
  try {
    const reg = await win.navigator?.serviceWorker?.getRegistration?.();
    (await reg?.getNotifications?.())?.forEach((n) => n.close());
  } catch {
    // They stay until the fan closes them.
  }
}

/**
 * Shows a system notification. Through the service worker registration when there is one (the
 * only way that works on Android Chrome, and the one whose click opens the match), else with the
 * plain Notification constructor. Returns false instead of throwing.
 */
export async function showNotification({ title, body, tag }, { win = globalThis, url } = {}) {
  const options = { body, tag, icon: ICON, badge: ICON, data: { url } };
  const sw = win.navigator?.serviceWorker;
  try {
    const reg = sw?.controller ? await sw.ready : await sw?.getRegistration?.();
    if (reg?.showNotification) {
      await reg.showNotification(title, options);
      return true;
    }
    const n = new win.Notification(title, options);
    pageNotifications.add(n);
    n.onclick = () => {
      win.focus?.();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

export function loadAlertPrefs(storage = localStorage) {
  const prefs = defaultPrefs();
  try {
    const saved = JSON.parse(storage.getItem(PREF_KEY) ?? 'null');
    if (saved && typeof saved === 'object') {
      return { on: Boolean(saved.on), events: { ...prefs.events, ...saved.events } };
    }
    prefs.on = storage.getItem(LEGACY_PREF_KEY) === 'on';
  } catch {
    // Unreadable or private mode: defaults.
  }
  return prefs;
}

export function saveAlertPrefs(prefs, storage = localStorage) {
  try {
    storage.setItem(PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}
