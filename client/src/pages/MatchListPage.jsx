import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { CricketBall } from '../components/CricketBall.jsx';
import { HomeStage } from '../components/HomeStage.jsx';
import { SkeletonList, ErrorState, EmptyState, LiveBadge } from '../components/States.jsx';
import { Shirt } from '../match/TossBoard.jsx';
import { kitOf } from '../match/toss.js';

/** What the match is at, in a few words. */
function matchNote({ tossOpen, result, score }) {
  if (tossOpen) return 'Toss time: call it now';
  if (result) return result;
  if (score.target === null) return '1st innings';
  return `Target ${score.target} · need ${Math.max(0, score.target - score.runs)}`;
}

/** One side on the board: shirt, name and score. */
function TeamRow({ match, team }) {
  const { score, innings = [score], tossOpen } = match; // an older server sends no innings
  const own = innings.find((i) => i.battingTeam === team);
  const batting = !tossOpen && match.status === 'live' && score.battingTeam === team;
  return (
    <p className={`match-team${batting ? ' match-team-batting' : ''}`}>
      <Shirt kit={kitOf(match, team)} />
      <span className="match-team-name">{team}</span>
      {tossOpen || !own ? (
        <span className="match-team-wait">{tossOpen ? '–' : 'Yet to bat'}</span>
      ) : (
        <>
          <span className="match-team-overs">({own.overs} ov)</span>
          <strong>
            {own.runs}/{own.wickets}
          </strong>
        </>
      )}
    </p>
  );
}

function MatchCard({ match }) {
  return (
    <li>
      <Link to={`/matches/${match.id}`} className="card match-card">
        <h2 className="visually-hidden">{match.title}</h2>
        {match.status === 'live' ? <LiveBadge /> : <span className="badge">Completed</span>}
        <div className="match-teams">
          {match.teams.map((team) => (
            <TeamRow key={team} match={match} team={team} />
          ))}
        </div>
        <div className="match-card-foot">
          <p className="match-card-note">{matchNote(match)}</p>
          <span className="match-card-go">
            <span className="match-card-ball" aria-hidden="true">
              <CricketBall colour="white" />
            </span>
            <span className="match-card-go-label">Watch match</span>
          </span>
        </div>
      </Link>
    </li>
  );
}

export function MatchListPage() {
  const [state, setState] = useState({ status: 'loading', matches: [], error: null });
  const [attempt, setAttempt] = useState(0); // bumping it loads again

  useEffect(() => {
    const controller = new AbortController();
    api('/api/matches', { signal: controller.signal })
      .then(({ matches }) => setState({ status: 'ready', matches, error: null }))
      .catch((err) => {
        if (err.name !== 'AbortError')
          setState({ status: 'error', matches: [], error: err.message });
      });
    return () => controller.abort();
  }, [attempt]);

  const load = () => {
    setState((s) => ({ ...s, status: 'loading', error: null }));
    setAttempt((n) => n + 1);
  };

  return (
    <main className="home">
      <h1 className="visually-hidden">Matches</h1>
      <HomeStage>
        {state.status === 'loading' && <SkeletonList label="Loading matches" />}
        {state.status === 'error' && (
          <ErrorState message={`Couldn't load matches. ${state.error}`} onRetry={load} />
        )}
        {state.status === 'ready' && state.matches.length === 0 && (
          <EmptyState title="No matches right now">
            <button type="button" className="button" onClick={load}>
              Refresh
            </button>
          </EmptyState>
        )}
        {state.status === 'ready' && state.matches.length > 0 && (
          <ul className="match-list">
            {state.matches.map((m) => (
              <MatchCard key={m.id} match={m} />
            ))}
          </ul>
        )}
      </HomeStage>
    </main>
  );
}
