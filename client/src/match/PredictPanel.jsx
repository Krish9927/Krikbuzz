import { useEffect, useState } from 'react';
import { BUCKETS, POINTS_ADJACENT, POINTS_EXACT, overKey } from './score.js';
import { LoginPrompt } from './LoginPrompt.jsx';

const TOAST_MS = 8000;

/**
 * Next-over card: pick how many runs the next over will go for. Locked when the server answers
 * 409 (the over has started) or when there is no over left to predict.
 *
 * next / inProgress: { cycle, innings, over } or null. picks: overKey -> { bucket, status }.
 */
export function PredictPanel({ next, inProgress, picks, onPredict, user }) {
  const [sending, setSending] = useState(null); // the over key being sent
  const [error, setError] = useState(null);

  const nextKey = next && overKey(next);
  const pick = next ? picks[nextKey] : null;
  const runningPick = inProgress ? picks[overKey(inProgress)] : null;
  const locked = !next || pick?.status === 'locked';

  const choose = async (bucket) => {
    setError(null);
    setSending(nextKey);
    try {
      await onPredict(next, bucket);
    } catch (err) {
      setError(err.status === 401 ? 'Your session has expired. Log in again.' : err.message);
    } finally {
      setSending(null);
    }
  };

  return (
    <section className="predict" aria-labelledby="predict-title">
      <div className="card predict-card">
        <h2 id="predict-title">
          {next ? `Over ${next.over + 1} · innings ${next.innings}` : 'Predictions closed'}
        </h2>
        <p className="muted">
          How many runs will the over go for? {POINTS_EXACT} points for the right range,{' '}
          {POINTS_ADJACENT} for the one next to it.
        </p>

        {!user ? (
          <LoginPrompt action="predict" />
        ) : locked ? (
          <p className="predict-locked" role="status" data-testid="predict-locked">
            🔒{' '}
            {next
              ? `Over ${next.over + 1} has started, so predictions for it are closed. The next over opens soon.`
              : 'No over left to predict in this innings.'}
          </p>
        ) : pick ? (
          <p className="predict-saved" role="status">
            {pick.status === 'duplicate'
              ? `You already predicted over ${next.over + 1}.`
              : `Locked in: ${pick.bucket} runs for over ${next.over + 1}.`}
          </p>
        ) : (
          <div className="bucket-buttons" role="group" aria-label={`Runs in over ${next.over + 1}`}>
            {BUCKETS.map((b) => (
              <button
                key={b}
                type="button"
                className="button bucket"
                aria-label={`${b} runs`}
                disabled={sending !== null}
                onClick={() => choose(b)}
              >
                {b}
              </button>
            ))}
          </div>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>

      {runningPick?.bucket && (
        <p className="muted predict-running">
          Over {inProgress.over + 1} in progress: you picked {runningPick.bucket}. The result shows
          when it ends.
        </p>
      )}
    </section>
  );
}

/** "Over 3: 8 runs (6-10). You picked 6-10: +10 points." Hides itself after a few seconds. */
export function ResultToast({ toast, onDismiss }) {
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(onDismiss, TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) return null;
  const tone = toast.points === POINTS_EXACT ? 'win' : toast.points > 0 ? 'near' : 'miss';
  return (
    <div className={`toast toast-${tone}`} role="status" data-testid="result-toast">
      <p>
        <strong>
          Over {toast.over + 1}: {toast.overRuns} runs ({toast.actualBucket}).
        </strong>{' '}
        You picked {toast.bucket}: {toast.points > 0 ? `+${toast.points} points` : 'no points'}.
      </p>
      <button type="button" className="link-button" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
