import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';

const MIN_GAP_MS = 3000;

/**
 * GET /api/matches/:id/squad while `active` (the Squad or Conditions tab is open). Refetches
 * when `version` (the match's cycle and last ball) moves, at most once every 3 s, so live figures and the matchup stay current
 * without a request per ball.
 */
export function useSquad(matchId, version, active) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const lastFetch = useRef(0);
  const fetchedVersion = useRef(null);

  useEffect(() => {
    if (!active || !matchId) return undefined;
    if (fetchedVersion.current === version && attempt === 0) return undefined;
    const controller = new AbortController();
    const wait = Math.max(0, lastFetch.current + MIN_GAP_MS - Date.now());
    const timer = setTimeout(() => {
      lastFetch.current = Date.now();
      api(`/api/matches/${matchId}/squad`, { signal: controller.signal })
        .then((view) => {
          fetchedVersion.current = version;
          setData(view);
          setError(null);
          setAttempt(0);
        })
        .catch((err) => err.name !== 'AbortError' && setError(err.message));
    }, wait);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [matchId, version, active, attempt]);

  // A manual retry fetches straight away, without waiting out the refresh gap.
  const retry = useCallback(() => {
    lastFetch.current = 0;
    setAttempt((n) => n + 1);
  }, []);
  return { data, error, retry };
}
