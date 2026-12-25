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

/** One button per side to call the toss, and what to say about it. */
function useTossCall({ cycle, toss: { pick, onPick } }) {
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);
  const choose = async (team) => {
    if (team === pick) return;
    setError(null);
    setSending(true);
    try {
      await onPick(team, cycle);
    } catch (err) {
      setError(err.status === 401 ? 'Your session has expired. Log in again.' : err.message);
    } finally {
      setSending(false);
    }
  };
  return { sending, error, choose };
}

function TossTeams({ match, pick, disabled, choose }) {
  return (
    <div className="toss-teams" role="group" aria-label="Call the toss">
      {match.teams.map((team) => (
        <button
          key={team}
          type="button"
          className={`toss-team toss-team-${kitOf(match, team)}`}
          aria-pressed={pick === team}
          disabled={disabled}
          onClick={() => choose(team)}
        >
          <Shirt kit={kitOf(match, team)} />
          <span>{team}</span>
        </button>
      ))}
    </div>
  );
}

function TossNote({ user, pick, open, error }) {
  if (error) return <p role="alert">{error}</p>;
  if (!user) return <LoginPrompt action="call the toss" />;
  if (!pick) return <p role="status">{`Right call: ${TOSS_POINTS} points`}</p>;
  return (
    <p role="status">
      {open ? `You picked ${pick}. Tap the other side to switch.` : `You picked ${pick}`}
    </p>
  );
}

/**
 * The toss of the next match, open during the second innings of this one: play never stops, so
 * the coin goes up as soon as this match ends. next: match.next; toss: { pick, onPick, user }.
 */
export function NextToss({ next, toss, live }) {
  const { sending, error, choose } = useTossCall({ cycle: next.cycle, toss });
  const { pick, user } = toss;
  return (
    <section className="card next-toss" aria-labelledby="next-toss-title">
      <h2 id="next-toss-title">Next match: who wins the toss?</h2>
      <p className="muted">The coin goes up as soon as this match ends.</p>
      <TossTeams match={next} pick={pick} disabled={!user || !live || sending} choose={choose} />
      <TossNote user={user} pick={pick} open={live} error={error} />
    </section>
  );
}

/**
 * On the stadium screen until the coin is up: both sides in their shirts, a countdown, and a
 * button per side to call the toss. The call can be switched until the countdown ends.
 * toss: { pick, onPick, user }.
 */
export function TossBoard({ match, toss, live, flipping }) {
  const { sending, error, choose } = useTossCall({ cycle: match.cycle, toss });
  const seconds = useSecondsLeft(0, match.toss.endsAt ?? 0);
  const open = live && !flipping && seconds > 0;
  const { pick, user } = toss;

  return (
    <section className="stadium-board toss-board" aria-labelledby="toss-title">
      <h2 id="toss-title" className="board-head">
        Who wins the toss?
        <strong className="toss-time" data-testid="toss-time">
          {open ? `${seconds}s` : live ? 'Coin is up' : 'Waiting'}
        </strong>
      </h2>
      <TossTeams match={match} pick={pick} disabled={!user || !open || sending} choose={choose} />
      <div className="toss-note">
        <TossNote user={user} pick={pick} open={open} error={error} />
      </div>
    </section>
  );
}
