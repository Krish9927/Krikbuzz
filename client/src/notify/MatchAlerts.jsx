import { useEffect } from 'react';
import { ALERT_TYPES } from './matchAlerts.js';

const TOAST_MS = 4500;

/** Bell button for match alerts, the events to alert on, and a note when the browser blocks. */
export function MatchAlertSettings({
  permission,
  prefs,
  onToggle,
  onEvent,
  onAllow,
  onTest,
  testResult,
}) {
  const on = prefs.on;
  return (
    <div className="alert-settings">
      <p className="alert-toggle">
        <button
          type="button"
          className="link-button"
          aria-pressed={on}
          onClick={onToggle}
          title="Get alerts for wickets, milestones and boundaries"
        >
          <span aria-hidden="true">{on ? '🔔' : '🔕'}</span> Match alerts {on ? 'on' : 'off'}
        </button>
      </p>
      {on && (
        <details className="alert-choices">
          <summary>Choose alerts</summary>
          <fieldset>
            <legend className="visually-hidden">Alert me for</legend>
            {ALERT_TYPES.map((t) => (
              <label key={t.type} className="alert-choice">
                <input
                  type="checkbox"
                  checked={prefs.events[t.type] !== false}
                  onChange={(e) => onEvent(t.type, e.target.checked)}
                />
                <span aria-hidden="true">{t.emoji}</span> {t.label}
              </label>
            ))}
          </fieldset>
        </details>
      )}
      {on && permission === 'default' && (
        <p className="muted alert-note">
          Background notifications aren&apos;t allowed yet, so alerts only show while this page is
          in front.{' '}
          {onAllow && (
            <button type="button" className="link-button" onClick={onAllow}>
              Allow notifications
            </button>
          )}{' '}
          If no prompt appears, click the icon at the left of the address bar and allow
          notifications for this site.
        </p>
      )}
      {on && permission === 'granted' && (
        <p className="muted alert-note">
          Background notifications are allowed: you get them when you switch tab or app.{' '}
          {onTest && (
            <button type="button" className="link-button" onClick={onTest}>
              Send a test
            </button>
          )}
          {testResult === 'sent' && (
            <span role="status">
              {' '}
              Test sent. Don&apos;t see it? Check your system&apos;s notification settings and Do
              Not Disturb for this browser.
            </span>
          )}
          {testResult === 'failed' && (
            <span role="alert"> This browser couldn&apos;t show the notification.</span>
          )}
        </p>
      )}
      {on && permission === 'denied' && (
        <p className="muted alert-note">
          Notifications are blocked, so alerts only show while this page is open. Allow
          notifications for this site in your browser settings to get them in the background.
        </p>
      )}
      {on && permission === 'unsupported' && (
        <p className="muted alert-note">
          This browser can&apos;t show notifications: alerts show on this page only.
        </p>
      )}
    </div>
  );
}

/** The latest alert while the fan is watching. Hides itself after a few seconds. */
export function AlertToast({ toast, onDismiss }) {
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(onDismiss, TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast, onDismiss]);

  return (
    <div className="alert-toast-region" role="status" aria-live="polite">
      {toast && (
        <div className={`alert-toast alert-${toast.type}`} data-testid="alert-toast">
          <span className="alert-emoji" aria-hidden="true">
            {toast.emoji}
          </span>
          <div className="alert-text">
            <p className="alert-title">{toast.title}</p>
            {toast.body && <p className="alert-body">{toast.body}</p>}
          </div>
          <button type="button" className="link-button" onClick={onDismiss}>
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}
