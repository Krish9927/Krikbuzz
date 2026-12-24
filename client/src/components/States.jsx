/** Grey placeholder cards shown while a list loads. */
export function SkeletonList({ count = 3, label = 'Loading' }) {
  return (
    <div className="skeleton-list" role="status" aria-live="polite" aria-busy="true">
      <span className="visually-hidden">{label}…</span>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card skeleton" aria-hidden="true">
          <div className="skeleton-line wide" />
          <div className="skeleton-line" />
        </div>
      ))}
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  return (
    <div className="state state-error" role="alert">
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="button" onClick={onRetry}>
          Retry
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, children }) {
  return (
    <div className="state">
      <p className="state-title">{title}</p>
      {children}
    </div>
  );
}

export function LiveBadge() {
  return (
    <span className="badge badge-live">
      <span className="dot" aria-hidden="true" />
      LIVE
    </span>
  );
}

const STATUS_TEXT = {
  connecting: 'Connecting…',
  live: 'Live',
  reconnecting: 'Reconnecting…',
  error: 'Disconnected',
};

/** Announces connection changes to screen readers too. */
export function ConnectionStatus({ status }) {
  return (
    <p className={`connection connection-${status}`} role="status" aria-live="polite">
      <span className="dot" aria-hidden="true" />
      {STATUS_TEXT[status] ?? status}
    </p>
  );
}
