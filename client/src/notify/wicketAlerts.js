// Wicket notifications: when a live wicket ball arrives while the tab is hidden, show a system
// notification. Everything browser-specific is passed in (win), so the rules are easy to test.

export const PREF_KEY = 'krikbuzz:wicketAlerts';
const ICON = '/icons/icon-192.png';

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

/**
 * Should this socket message pop a notification? Only a new wicket ball (not one replayed after a
 * reconnect), only while the page is hidden, and only when the fan turned alerts on and allowed them.
 */
export function shouldNotify(msg, { hidden, enabled, permission }) {
  return Boolean(
    enabled &&
    hidden &&
    permission === 'granted' &&
    msg?.type === 'ball' &&
    !msg.replay &&
    msg.ball?.wicket,
  );
}

/** { title, body, tag } for a wicket ball. `match` is the match summary, if known. */
export function wicketNotification(ball, match) {
  const side = match?.innings?.[ball.innings - 1]?.battingTeam;
  const score = ball.scoreAfter
    ? `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets} (${ball.scoreAfter.overs} ov)`
    : '';
  const out = ball.batter ? `${ball.batter} out` : 'Wicket';
  const who = ball.bowler ? `${out} (${ball.bowler} bowling)` : out;
  return {
    title: `Wicket! ${[side, score].filter(Boolean).join(' ')}`.trim(),
    body: [who, match?.title].filter(Boolean).join(' · '),
    // One notification per ball, even if two tabs of the match are open.
    tag: `wicket-${match?.id ?? 'match'}-${ball.cycle ?? 0}-${ball.seq}`,
  };
}

/**
 * Shows the notification. Through the service worker when one controls the page (the only way
 * that works on Android Chrome), else with the plain Notification constructor.
 */
export async function showNotification({ title, body, tag }, { win = globalThis, url } = {}) {
  const options = { body, tag, icon: ICON, badge: ICON, data: { url } };
  const sw = win.navigator?.serviceWorker;
  try {
    if (sw?.controller) {
      const reg = await sw.ready;
      await reg.showNotification(title, options);
      return true;
    }
    const n = new win.Notification(title, options);
    n.onclick = () => {
      win.focus?.();
      n.close();
    };
    return true;
  } catch {
    return false;
  }
}

export function loadAlertPref(storage = localStorage) {
  try {
    return storage.getItem(PREF_KEY) === 'on';
  } catch {
    return false;
  }
}

export function saveAlertPref(on, storage = localStorage) {
  try {
    storage.setItem(PREF_KEY, on ? 'on' : 'off');
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}
