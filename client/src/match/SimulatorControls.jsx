import { useState } from 'react';
import { api } from '../api/client.js';

const SPEEDS = [
  { ms: 1000, label: 'Fast (1 s)' },
  { ms: 2500, label: 'Normal (2.5 s)' },
  { ms: 5000, label: 'Slow (5 s)' },
];

/** Admin-only simulator panel. Render it only for admins; the server checks the role too. */
export function SimulatorControls({ matchId, token }) {
  const [status, setStatus] = useState(null); // { running, intervalMs } after the first action
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const send = async (body) => {
    setBusy(true);
    setError(null);
    try {
      const { simulator } = await api(`/api/matches/${matchId}/simulate`, {
        method: 'POST',
        body,
        token,
      });
      setStatus(simulator);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    if (window.confirm('Start a new match cycle? The current scores reset to 0.')) {
      send({ action: 'reset' });
    }
  };

  return (
    <details className="card admin">
      <summary>Simulator (admin)</summary>
      <div className="admin-row" role="group" aria-label="Simulator controls">
        <button
          type="button"
          className="button button-small"
          disabled={busy}
          onClick={() => send({ action: 'start' })}
        >
          Start
        </button>
        <button
          type="button"
          className="button button-small"
          disabled={busy}
          onClick={() => send({ action: 'stop' })}
        >
          Stop
        </button>
        <button type="button" className="button button-small" disabled={busy} onClick={reset}>
          Reset
        </button>
        <label className="admin-speed">
          Speed{' '}
          <select
            disabled={busy}
            value={status?.intervalMs ?? ''}
            onChange={(e) => send({ action: 'speed', intervalMs: Number(e.target.value) })}
          >
            <option value="" disabled>
              Choose…
            </option>
            {SPEEDS.map((s) => (
              <option key={s.ms} value={s.ms}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="muted" role="status">
        {status
          ? `${status.running ? 'Running' : 'Stopped'}, one ball every ${status.intervalMs / 1000} s.`
          : 'Use a control to see the simulator status.'}
      </p>
      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </details>
  );
}
