import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import { CricketBall } from '../components/CricketBall.jsx';
import { HomeStage } from '../components/HomeStage.jsx';
import { SkeletonList, ErrorState, EmptyState, LiveBadge } from '../components/States.jsx';

function MatchCard({ match }) {
  const { score } = match;
  return (
    <li>
      <Link to={`/matches/${match.id}`} className="card match-card">
        <div className="match-card-top">
          <h2>{match.title}</h2>
          {match.status === 'live' ? <LiveBadge /> : <span className="badge">Completed</span>}
        </div>
        <p className="match-card-score">
          <span className="match-card-team">{score.battingTeam}</span>
          <strong>
            {score.runs}/{score.wickets}
          </strong>
          <span className="match-card-overs">({score.overs} ov)</span>
        </p>
        {match.result ? (
          <p className="muted">{match.result}</p>
        ) : (
          score.target !== null && (
            <p className="muted">
              Target {score.target} · need {Math.max(0, score.target - score.runs)}
            </p>
          )
        )}
        <span className="match-card-go">
          <span className="match-card-ball" aria-hidden="true">
            <CricketBall colour="white" />
          </span>
          <span className="match-card-go-label">Watch match</span>
        </span>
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
