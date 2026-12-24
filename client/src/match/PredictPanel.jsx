import { useEffect, useState } from 'react';
import { BUCKETS, POINTS_ADJACENT, POINTS_EXACT, overKey } from './score.js';
import { MARKETS, optionLabel } from './markets.js';
import { LoginPrompt } from './LoginPrompt.jsx';

const TOAST_MS = 8000;
const MARKET_LABEL = Object.fromEntries(MARKETS.map((m) => [m.key, m.label.toLowerCase()]));

/** "runs 6-10, wicket yes, sixes 1" for the picks of one over. */
function picksText(pick) {
  const parts = [];
  if (pick?.bucket) parts.push(`runs ${pick.bucket}`);
  for (const m of MARKETS) {
    const o = pick?.markets?.[m.key];
    if (o != null) parts.push(`${m.label.toLowerCase()} ${optionLabel(o).toLowerCase()}`);
  }
  return parts.join(', ');
}

/**
 * Next-over card: the runs range plus the other markets (wicket, sixes, fours, singles,
 * doubles, extras). Each pick is made once and adds up; all lock at the over's first ball (the
 * server answers 409) or when there is no over left to predict.
 *
 * next / inProgress: { cycle, innings, over } or null.
 * picks: overKey -> { bucket, markets, status, duplicate }.
 */
export function PredictPanel({ next, inProgress, picks, onPredict, user }) {
  const [sending, setSending] = useState(null); // what is being sent
  const [error, setError] = useState(null);

  const nextKey = next && overKey(next);
  const pick = next ? picks[nextKey] : null;
  const runningPick = inProgress ? picks[overKey(inProgress)] : null;
  const locked = !next || pick?.status === 'locked';
  // Just a runs range reads "you picked 0-5"; with market picks, every pick is listed.
  const runningMarkets = Object.values(runningPick?.markets ?? {}).some((v) => v != null);
  const runningText =
    runningPick?.bucket && !runningMarkets ? runningPick.bucket : picksText(runningPick);
  // Older picks have no `duplicate`: then it was the runs range.
  const runsDuplicate =
    pick?.status === 'duplicate' && (pick.duplicate == null || pick.duplicate === 'runs');

  const send = async (choice, id) => {
    setError(null);
    setSending(id);
    try {
      await onPredict(next, choice);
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
        ) : (
          <>
            {pick?.bucket ? (
              <p className="predict-saved" role="status">
                Locked in: {pick.bucket} runs for over {next.over + 1}.
              </p>
            ) : runsDuplicate ? (
              <p className="predict-saved" role="status">
                You already predicted over {next.over + 1}.
              </p>
            ) : (
              <div
                className="bucket-buttons"
                role="group"
                aria-label={`Runs in over ${next.over + 1}`}
              >
                {BUCKETS.map((b) => (
                  <button
                    key={b}
                    type="button"
                    className="button bucket"
                    aria-label={`${b} runs`}
                    disabled={sending !== null}
                    onClick={() => send(b, 'runs')}
                  >
                    {b}
                  </button>
                ))}
              </div>
            )}

            <h3 className="markets-title">More picks for this over</h3>
            <p className="muted markets-help">
              Each pick is worth its points if it comes true. Rarer calls pay more.
            </p>
            <div className="markets">
              {MARKETS.map((m) => {
                const chosen = pick?.markets?.[m.key] ?? null;
                const already = pick?.status === 'duplicate' && pick.duplicate === m.key;
                return (
                  <div key={m.key} className="market">
                    <p className="market-question" id={`market-${m.key}`}>
                      {m.question}
                    </p>
                    <div
                      className="market-options"
                      role="group"
                      aria-label={`${m.label} in over ${next.over + 1}`}
                    >
                      {m.options.map((o) => (
                        <button
                          key={o}
                          type="button"
                          className="market-option"
                          aria-pressed={chosen === o}
                          aria-label={`${m.label}: ${optionLabel(o)}, ${m.points[o]} points`}
                          disabled={sending !== null || chosen !== null || already}
                          onClick={() => send({ market: m.key, option: o }, m.key)}
                        >
                          <span className="market-option-label">{optionLabel(o)}</span>
                          <span className="market-option-points">{m.points[o]} pts</span>
                        </button>
                      ))}
                    </div>
                    {already && <p className="muted market-note">Already picked for this over.</p>}
                  </div>
                );
              })}
            </div>
          </>
        )}
        {error && (
          <p className="field-error" role="alert">
            {error}
          </p>
        )}
      </div>

      {runningText && (
        <p className="muted predict-running">
          Over {inProgress.over + 1} in progress: you picked {runningText}. The result shows when it
          ends.
        </p>
      )}
    </section>
  );
}

/**
 * "Over 3: 8 runs (6-10). You picked 6-10: +10 points." With market picks too: the total and
 * the points per pick. Hides itself after a few seconds.
 */
export function ResultToast({ toast, onDismiss }) {
  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(onDismiss, TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) return null;
  if (toast.toss) {
    return (
      <div
        key={toast.at}
        className={`toast toast-${toast.points > 0 ? 'win' : 'miss'}`}
        role="status"
        data-testid="result-toast"
      >
        <p>
          <strong>{toast.winner} won the toss.</strong> You picked {toast.team}:{' '}
          {toast.points > 0 ? `+${toast.points} points` : 'no points'}.
        </p>
        <button type="button" className="link-button" onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    );
  }
  const hasMarkets = toast.markets && Object.keys(toast.markets).length > 0;
  const tone = toast.points >= POINTS_EXACT ? 'win' : toast.points > 0 ? 'near' : 'miss';
  const won = toast.points > 0 ? `+${toast.points} points` : 'no points';
  const parts = hasMarkets
    ? Object.entries(toast.breakdown ?? {}).map(
        ([k, p]) => `${k === 'runs' ? 'runs' : MARKET_LABEL[k]} ${p > 0 ? `+${p}` : '0'}`,
      )
    : [];
  return (
    <div key={toast.at} className={`toast toast-${tone}`} role="status" data-testid="result-toast">
      <p>
        <strong>
          Over {toast.over + 1}: {toast.overRuns} runs ({toast.actualBucket}).
        </strong>{' '}
        {hasMarkets
          ? `You scored ${won} (${parts.join(', ')}).`
          : `You picked ${toast.bucket}: ${won}.`}
      </p>
      <button type="button" className="link-button" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
