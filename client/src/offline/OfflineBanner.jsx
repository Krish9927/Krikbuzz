import { formatUpdated } from './scorecardCache.js';

/** "Offline, last updated 14:32": the scorecard on screen is the one saved on this device. */
export function OfflineBanner({ savedAt }) {
  return (
    <div className="banner banner-offline" role="status">
      <span>
        <strong>Offline</strong>
        {savedAt ? (
          <>
            , last updated{' '}
            <time dateTime={new Date(savedAt).toISOString()}>{formatUpdated(savedAt)}</time>.
            Showing the last scorecard saved on this device.
          </>
        ) : (
          '. Waiting for the connection to come back.'
        )}
      </span>
    </div>
  );
}
