import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api/client.js';
import { useMatchSocket } from '../hooks/useMatchSocket.js';
import { ErrorState, SkeletonList } from '../components/States.jsx';
import { MatchCentre } from '../match/MatchCentre.jsx';

/** How many recent balls to load when opening a match. */
const HISTORY = 60;

export function MatchPage() {
  const { id } = useParams();
  const [since, setSince] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api('/api/matches', { signal: controller.signal })
      .then(({ matches }) => {
        const match = matches.find((m) => m.id === id);
        if (!match) setLoadError('This match does not exist.');
        else setSince(Math.max(0, match.lastSeq - HISTORY));
      })
      .catch((err) => err.name !== 'AbortError' && setLoadError(err.message));
    return () => controller.abort();
  }, [id, attempt]);

  const feed = useMatchSocket(since === null ? null : id, { initialSince: since ?? 0 });

  const retry = () => {
    setLoadError(null);
    setAttempt((n) => n + 1);
  };

  return (
    <main className="page page-wide">
      <p className="back">
        <Link to="/">← All matches</Link>
      </p>
      {loadError ? (
        <ErrorState message={`Couldn't open the match. ${loadError}`} onRetry={retry} />
      ) : feed.status === 'error' ? (
        <ErrorState message={feed.error ?? 'Lost the live feed.'} onRetry={retry} />
      ) : !feed.match ? (
        <SkeletonList count={3} label="Loading match" />
      ) : (
        <MatchCentre feed={feed} />
      )}
    </main>
  );
}
