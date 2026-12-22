import { useCallback, useEffect, useRef, useState } from 'react';
import {
  loadAlertPref,
  notificationSupport,
  requestNotificationPermission,
  saveAlertPref,
  shouldNotify,
  showNotification,
  wicketNotification,
} from './wicketAlerts.js';

/**
 * Wicket alerts for one match page. Returns { permission, enabled, toggle, onMessage }:
 * feed every socket message to onMessage (it learns the match from hello, cycle and ball
 * messages); toggle() asks for permission the first time.
 */
export function useWicketAlerts({ win = globalThis } = {}) {
  const [permission, setPermission] = useState(() => notificationSupport(win));
  const [wanted, setWanted] = useState(loadAlertPref);
  const enabled = wanted && permission === 'granted';

  // onMessage is called from the socket handler: read the latest values through a ref.
  const latest = useRef({ enabled, permission });
  const matchRef = useRef(null);
  useEffect(() => {
    latest.current = { enabled, permission };
  });

  const toggle = useCallback(async () => {
    if (enabled) {
      setWanted(false);
      saveAlertPref(false);
      return;
    }
    const answer =
      notificationSupport(win) === 'default'
        ? await requestNotificationPermission(win)
        : notificationSupport(win);
    setPermission(answer);
    const on = answer === 'granted';
    setWanted(on);
    saveAlertPref(on);
  }, [enabled, win]);

  const onMessage = useCallback(
    (msg) => {
      if (msg?.match) matchRef.current = msg.match;
      const { enabled: on, permission: perm } = latest.current;
      const hidden = win.document?.visibilityState === 'hidden';
      if (!shouldNotify(msg, { hidden, enabled: on, permission: perm })) return;
      showNotification(wicketNotification(msg.ball, matchRef.current), {
        win,
        url: win.location?.href,
      });
    },
    [win],
  );

  return { permission, enabled, toggle, onMessage };
}
