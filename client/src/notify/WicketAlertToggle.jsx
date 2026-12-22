/** Bell button that turns wicket notifications on or off; explains when they can't be used. */
export function WicketAlertToggle({ permission, enabled, onToggle }) {
  if (permission === 'unsupported') return null;
  if (permission === 'denied') {
    return (
      <p className="alert-toggle muted">
        Wicket alerts are blocked. Allow notifications for this site in your browser settings.
      </p>
    );
  }
  return (
    <p className="alert-toggle">
      <button
        type="button"
        className="link-button"
        aria-pressed={enabled}
        onClick={onToggle}
        title="Get a notification when a wicket falls while this tab is in the background"
      >
        <span aria-hidden="true">{enabled ? '🔔' : '🔕'}</span> Wicket alerts{' '}
        {enabled ? 'on' : 'off'}
      </button>
    </p>
  );
}
