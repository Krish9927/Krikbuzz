import { useState } from 'react';
import { createPortal } from 'react-dom';
import { HeaderIcon } from '../components/HeaderIcon.jsx';
import { ALERT_TYPES } from './matchAlerts.js';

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
  // The bell lives in the header, so it stays in reach while scrolling (without one: in place).
  const [slot] = useState(() => document.getElementById('header-slot'));
  const bell = (
    <p className="alert-toggle">
      <button
        type="button"
        className="link-button"
        aria-pressed={on}
        onClick={onToggle}
        title="Get alerts for wickets, milestones and boundaries"
      >
        <span
          key={String(on)} // rings again on each switch
          className={on ? 'alert-bell alert-bell-on' : 'alert-bell'}
          aria-hidden="true"
        >
          <HeaderIcon name="bell" off={!on} />
        </span>{' '}
        <span className="alert-label">Match alerts {on ? 'on' : 'off'}</span>
      </button>
    </p>
  );
  if (!on) return slot ? createPortal(bell, slot) : bell;
  return (
    <div className="alert-settings">
      {slot ? createPortal(bell, slot) : bell}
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
      {permission === 'default' && (
        <p className="muted alert-note">
          Notifications aren&apos;t allowed yet, so you won&apos;t get alerts.{' '}
          {onAllow && (
            <button type="button" className="link-button" onClick={onAllow}>
              Allow notifications
            </button>
          )}{' '}
          If no prompt appears, click the icon at the left of the address bar and allow
          notifications for this site.
        </p>
      )}
      {permission === 'granted' && (
        <p className="muted alert-note">
          You get alerts when you switch to another tab or app, not while you watch here.{' '}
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
      {permission === 'denied' && (
        <p className="muted alert-note">
          Notifications are blocked, so you won&apos;t get alerts. Allow notifications for this site
          in your browser settings.
        </p>
      )}
      {permission === 'unsupported' && (
        <p className="muted alert-note">
          This browser can&apos;t show notifications, so match alerts don&apos;t work here.
        </p>
      )}
    </div>
  );
}
