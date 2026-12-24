import { useState } from 'react';
import { useSecondsLeft } from '../hooks/useSecondsLeft.js';
import { LoginPrompt } from './LoginPrompt.jsx';
import { kitOf, TOSS_POINTS } from './toss.js';

/** A small shirt in the team's colour. */
export function Shirt({ kit }) {
  return (
    <svg className={`shirt shirt-${kit}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M8 3 2 6.5 4.5 11 7 9.8V21h10V9.8l2.5 1.2L22 6.5 16 3a4 4 0 0 1-8 0Z" />
    </svg>
  );
}

/**
 * On the stadium screen until the coin is up: both sides in their shirts, a countdown, and a
 * button per side to call the toss. The call can be switched until the countdown ends.
 * toss: { pick, onPick, user }.
 */
export function TossBoard({ match, toss, live, flipping }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const seconds = useSecondsLeft(0, match.toss.endsAt ?? 0);
  const open = live && !flipping && seconds > 0;
  const { pick, onPick, user } = toss;

  const choose = async (team) => {
    if (team === pick) return;
    setError(null);
    setSending(true);
    try {
      await onPick(team, match.cycle);
    } catch (err) {
      setError(err.status === 401 ? 'Your session has expired. Log in again.' : err.message);
    } finally {
      setSending(false);
    }
  };

  let note = `Right call: ${TOSS_POINTS} points`;
  if (pick)
    note = open ? `You picked ${pick}. Tap the other side to switch.` : `You picked ${pick}`;

  return (
    <section className="stadium-board toss-board" aria-labelledby="toss-title">
      <h2 id="toss-title" className="board-head">
        Who wins the toss?
        <strong className="toss-time" data-testid="toss-time">
          {open ? `${seconds}s` : live ? 'Coin is up' : 'Waiting'}
        </strong>
      </h2>
      <div className="toss-teams" role="group" aria-label="Call the toss">
        {match.teams.map((team) => (
          <button
            key={team}
            type="button"
            className={`toss-team toss-team-${kitOf(match, team)}`}
            aria-pressed={pick === team}
            disabled={!user || !open || sending}
            onClick={() => choose(team)}
          >
            <Shirt kit={kitOf(match, team)} />
            <span>{team}</span>
          </button>
        ))}
      </div>
      <div className="toss-note">
        {error ? (
          <p role="alert">{error}</p>
        ) : user ? (
          <p role="status">{note}</p>
        ) : (
          <LoginPrompt action="call the toss" />
        )}
      </div>
    </section>
  );
}
