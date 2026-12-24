import { useCallback, useEffect, useRef, useState } from 'react';
import {
  alertContent,
  closeNotifications,
  isAway,
  loadAlertPrefs,
  notificationSupport,
  PREF_KEY,
  pickAlert,
  requestNotificationPermission,
  saveAlertPrefs,
  showNotification,
} from './matchAlerts.js';

/**
 * Match alerts for one match page. Feed every socket message to onMessage (it learns the match
 * from hello, cycle and ball messages). Alerts are system notifications for a fan who is in
 * another tab or app; nothing pops up while they watch the match. Turning alerts on asks for
 * notification permission the first time.
 */
export function useMatchAlerts({ win = globalThis } = {}) {
  const [permission, setPermission] = useState(() => notificationSupport(win));
  const [prefs, setPrefs] = useState(loadAlertPrefs);

  // onMessage is called from the socket handler: read the latest values through a ref.
  const latest = useRef({ prefs, permission });
  const matchRef = useRef(null);
  useEffect(() => {
    latest.current = { prefs, permission };
  });

  // Back on the page: the alerts have done their job, so close them. The fan may also have
  // allowed or blocked notifications in the browser settings meanwhile.
  useEffect(() => {
    const refresh = () => {
      setPermission(notificationSupport(win));
      if (!isAway(win)) closeNotifications(win);
    };
    win.addEventListener?.('focus', refresh);
    win.document?.addEventListener?.('visibilitychange', refresh);
    return () => {
      win.removeEventListener?.('focus', refresh);
      win.document?.removeEventListener?.('visibilitychange', refresh);
    };
  }, [win]);

  // Alerts turned on or off (or events picked) in another tab apply here too.
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === PREF_KEY || e.key === null) setPrefs(loadAlertPrefs());
    };
    win.addEventListener?.('storage', onStorage);
    return () => win.removeEventListener?.('storage', onStorage);
  }, [win]);

  const update = useCallback((next) => {
    setPrefs(next);
    saveAlertPrefs(next);
  }, []);

  const toggle = useCallback(async () => {
    const { prefs: current } = latest.current;
    if (current.on) return update({ ...current, on: false });
    const answer =
      notificationSupport(win) === 'default'
        ? await requestNotificationPermission(win)
        : notificationSupport(win);
    setPermission(answer);
    update({ ...current, on: true });
  }, [update, win]);

  const setEvent = useCallback(
    (type, on) => {
      const { prefs: current } = latest.current;
      update({ ...current, events: { ...current.events, [type]: on } });
    },
    [update],
  );

  const onMessage = useCallback(
    (msg) => {
      if (msg?.match) matchRef.current = msg.match;
      const { prefs: p, permission: perm } = latest.current;
      if (perm !== 'granted' || !isAway(win)) return;
      const type = pickAlert(msg, p);
      if (!type) return;
      const content = alertContent(type, msg.ball, matchRef.current);
      if (!content) return;
      showNotification(content, { win, url: win.location?.href }).then(() => {
        if (!isAway(win)) closeNotifications(win); // came back while it was being shown
      });
    },
    [win],
  );

  /** Asks again for notification permission (the first prompt may have been dismissed). */
  const allow = useCallback(async () => {
    const answer = await requestNotificationPermission(win);
    setPermission(answer);
    return answer;
  }, [win]);

  /** Shows a system notification now, so the fan can check their device lets them through. */
  const [testResult, setTestResult] = useState(null); // null | 'sent' | 'failed'
  const sendTest = useCallback(async () => {
    const ok = await showNotification(
      {
        title: 'Krikbuzz alerts are working',
        body: 'You will get alerts like this when you are away from the match.',
        tag: 'krikbuzz-test',
      },
      { win, url: win.location?.href },
    );
    setTestResult(ok ? 'sent' : 'failed');
  }, [win]);

  return {
    permission,
    prefs,
    toggle,
    setEvent,
    allow,
    sendTest,
    testResult,
    onMessage,
  };
}
