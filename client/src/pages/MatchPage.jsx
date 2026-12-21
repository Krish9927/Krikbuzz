import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useMatchSocket } from '../hooks/useMatchSocket.js';
import { ConnectionStatus, ErrorState, SkeletonList } from '../components/States.jsx';

/** How many recent balls to load when opening a match. */
const HISTORY = 60;

/**
 * Foundation view: connection status, score and recent balls. The full match centre
 * (scoreboard, commentary, tabs) is built in feat/client-match-centre.
 */
export function MatchPage() {
  const { id } = useParams();
  const [since, setSince] = useState(null);
  const [loadError, setLoadError] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    api('/api/matches', { signal: controller.signal })
      .then(({ matches }) => {
        const match = matches.find((m) => m.id === id);
        if (!match) return setLoadError('Match not found.');
        setSince(Math.max(0, match.lastSeq - HISTORY));
      })
      .catch((err) => err.name !== 'AbortError' && setLoadError(err.message));
    return () => controller.abort();
  }, [id]);

  const feed = useMatchSocket(since === null ? null : id, { initialSince: since ?? 0 });

  if (loadError)
    return (
      <main className="page">
        <ErrorState message={loadError} />
      </main>
    );
  if (since === null || !feed.match) {
    return (
      <main className="page">
        <SkeletonList count={2} label="Loading match" />
      </main>
    );
  }

  const innings = feed.match.innings[feed.match.currentInnings];
  const s = innings.state;
  const overs = `${Math.floor(s.legalBalls / 6)}.${s.legalBalls % 6}`;
  return (
    <main className="page">
      <p>
        <Link to="/">← All matches</Link>
      </p>
      <h1>{feed.match.title}</h1>
      <ConnectionStatus status={feed.status} />
      <p className="score score-large">
        {innings.battingTeam}{' '}
        <strong>
          {s.runs}/{s.wickets}
        </strong>{' '}
        <span className="muted">({overs} ov)</span>
      </p>
      {feed.match.result && <p>{feed.match.result}</p>}
      <ol className="ball-list" aria-label="Recent balls" reversed>
        {[...feed.balls]
          .reverse()
          .slice(0, 12)
          .map((b) => (
            <li key={b.seq}>
              <span className="ball-label">{b.label}</span>{' '}
              {b.commentary?.text ??
                (b.wicket ? 'WICKET' : `${b.runs} run${b.runs === 1 ? '' : 's'}`)}
            </li>
          ))}
      </ol>
    </main>
  );
}
