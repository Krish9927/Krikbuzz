import { useState } from 'react';
import { api } from '../api/client.js';
import { ballChip, recentOvers } from './score.js';

/** Overs shown at first, and how many more each "View more" adds. */
export const FIRST_OVERS = 2;
export const MORE_OVERS = 4;
/** How far back (in balls) one fetch of older overs reaches: a whole T20 match fits. */
const LOOKBACK = 300;

function Chip({ ball }) {
  const chip = ballChip(ball);
  return (
    <span className={`chip chip-${chip.kind}`} title={chip.label}>
      <span aria-hidden="true">{chip.text}</span>
      <span className="visually-hidden">{chip.label}</span>
    </span>
  );
}

/**
 * The last two overs of the innings in progress, newest first. "View more" shows earlier overs,
 * fetching them from the server when they are older than the balls the page loaded.
 * Mount it with a key per cycle and innings, so a new innings starts collapsed.
 */
export function RecentOvers({ match, balls }) {
  const [shown, setShown] = useState(FIRST_OVERS);
  const [older, setOlder] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [exhausted, setExhausted] = useState(false); // the server had nothing older

  const overs = recentOvers(match, balls, older);
  const oldest = overs.at(-1);
  // Over 1 is missing from what we have: earlier overs exist on the server.
  const moreOnServer = Boolean(oldest && oldest.over > 0) && !exhausted;
  const canShowMore = overs.length > shown || moreOnServer;

  async function viewMore() {
    const next = shown + MORE_OVERS;
    setShown(next);
    if (overs.length >= next || !moreOnServer) return;
    const firstSeq = Math.min(...overs.flatMap((o) => o.balls.map((b) => b.seq)));
    setLoading(true);
    setError(null);
    try {
      const since = Math.max(0, firstSeq - LOOKBACK);
      const { balls: fetched } = await api(`/api/matches/${match.id}/balls?since=${since}`);
      const earlier = fetched.filter(
        (b) =>
          b.seq < firstSeq &&
          b.cycle === oldest.balls[0].cycle &&
          b.innings === oldest.balls[0].innings,
      );
      if (earlier.length === 0) setExhausted(true);
      setOlder((prev) => [...earlier, ...prev]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="recent-overs card" aria-labelledby="recent-overs-title">
      <h2 id="recent-overs-title">{shown > FIRST_OVERS ? 'Overs' : 'Recent overs'}</h2>
      {overs.length === 0 ? (
        <p className="muted">Waiting for the first ball…</p>
      ) : (
        <ol className="over-rows">
          {overs.slice(0, shown).map((o, i) => (
            <li key={o.over} className={i === 0 ? 'over-row over-row-current' : 'over-row'}>
              <div className="over-row-head">
                <span className="over-row-label">Over {o.over + 1}</span>
                {o.bowler && <span className="muted over-row-bowler">{o.bowler}</span>}
                <span className="over-row-runs">
                  {o.runs} run{o.runs === 1 ? '' : 's'}
                </span>
              </div>
              <ol className="chips" aria-label={`Over ${o.over + 1}`}>
                {o.balls.map((b) => (
                  <li key={b.seq}>
                    <Chip ball={b} />
                  </li>
                ))}
              </ol>
              {i === 0 && o.complete && (
                <p className="over-break muted" data-testid="over-break">
                  End of over {o.over + 1} · short break before the next one
                </p>
              )}
            </li>
          ))}
        </ol>
      )}
      {error && (
        <p className="muted" role="alert">
          Couldn&apos;t load earlier overs. {error}
        </p>
      )}
      {(canShowMore || shown > FIRST_OVERS) && (
        <div className="over-actions">
          {canShowMore && (
            <button
              type="button"
              className="button button-secondary"
              onClick={viewMore}
              disabled={loading}
            >
              {loading ? 'Loading…' : 'View more'}
            </button>
          )}
          {shown > FIRST_OVERS && (
            <button type="button" className="link-button" onClick={() => setShown(FIRST_OVERS)}>
              Show less
            </button>
          )}
        </div>
      )}
    </section>
  );
}
