import { useEffect, useState } from 'react';
import {
  ballChip,
  currentScore,
  describeBall,
  feedOvers,
  latestBallOfInnings,
  scoreAnnouncement,
} from './score.js';
import { Stadium } from './Stadium.jsx';
import { tossOpen, tossResult } from './toss.js';
import { LoginPrompt } from './LoginPrompt.jsx';
import { RecentOvers } from './RecentOvers.jsx';
import { api } from '../api/client.js';
import { useThrottledValue } from '../hooks/useThrottledValue.js';

const BANNER_MS = 8000;
const ANNOUNCE_EVERY_MS = 10_000;

const PILL = {
  connecting: { text: 'Connecting…', kind: 'pending' },
  live: { text: 'Live', kind: 'live' },
  reconnecting: { text: 'Reconnecting…', kind: 'pending' },
  error: { text: 'Disconnected', kind: 'error' },
  offline: { text: 'Offline', kind: 'error' },
};

export function ConnectionPill({ status }) {
  const pill = PILL[status] ?? PILL.connecting;
  return (
    <p className={`pill pill-${pill.kind}`} role="status" aria-live="polite">
      <span className="dot" aria-hidden="true" />
      {pill.text}
    </p>
  );
}

function BallChip({ ball }) {
  const chip = ballChip(ball);
  return (
    <span className={`chip chip-${chip.kind}`} title={chip.label}>
      <span aria-hidden="true">{chip.text}</span>
      <span className="visually-hidden">{chip.label}</span>
    </span>
  );
}

/** Overs of commentary shown at first, and how many more each "View more" adds. */
export const FEED_FIRST_OVERS = 2;
export const FEED_MORE_OVERS = 2;
/** How far back (in balls) one fetch of older commentary reaches. */
const FEED_LOOKBACK = 300;

const AI_PROBLEM = {
  limit: 'AI limit reached for now. Showing the standard commentary.',
  unavailable: "AI isn't available right now. Showing the standard commentary.",
};

/**
 * One ball's line. It is predefined until a fan clicks "AI commentary"; if the AI has no requests
 * left, a message says so and the predefined line stays. Without `matchId` there is no button.
 */
function BallCommentary({ ball, matchId, token }) {
  const [answer, setAnswer] = useState(null);
  const [message, setMessage] = useState(null);
  const [loading, setLoading] = useState(false);

  // An AI line someone else asked for arrives on the ball itself.
  const commentary =
    ball.commentary?.source === 'llm' ? ball.commentary : (answer ?? ball.commentary);
  const isAi = commentary?.source === 'llm';

  async function askAi() {
    if (loading) return;
    if (!token) {
      setMessage(<LoginPrompt action="get AI commentary" />);
      return;
    }
    setLoading(true);
    setMessage(null);
    try {
      const result = await api(`/api/matches/${matchId}/balls/${ball.seq}/commentary`, {
        method: 'POST',
        token,
      });
      setAnswer(result.commentary);
      setMessage(AI_PROBLEM[result.problem] ?? null);
    } catch (err) {
      setMessage(
        err.status === 401
          ? 'Your session has expired. Log in again to get AI commentary.'
          : err.status === 429
            ? `Too many requests. Try again in ${err.retryAfter ?? 60}s.`
            : err.message,
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="feed-body">
      <p className={commentary ? 'feed-text' : 'feed-text muted'}>
        {commentary?.text ?? describeBall(ball)}
        {isAi && <span className="ai-badge">AI</span>}
      </p>
      {matchId && !isAi && (
        <button
          type="button"
          className="ai-button"
          onClick={askAi}
          aria-disabled={loading}
          aria-label={`AI commentary for ball ${ball.label}`}
        >
          {loading ? 'Writing…' : 'AI commentary'}
        </button>
      )}
      <div className="ai-message" role="status">
        {!isAi && message}
      </div>
    </div>
  );
}

/**
 * Ball-by-ball commentary, newest first: the last two overs, then "View more" for earlier ones.
 * With `matchId`, overs older than the balls the page loaded are fetched from the server.
 */
export function BallFeed({ balls, matchId, token }) {
  const [shown, setShown] = useState(FEED_FIRST_OVERS);
  const [older, setOlder] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [exhausted, setExhausted] = useState(false);

  const overs = feedOvers([...older, ...balls]);
  const firstSeq = overs.length ? Math.min(...overs.at(-1).balls.map((b) => b.seq)) : null;
  const moreOnServer = Boolean(matchId) && !exhausted && firstSeq !== null && firstSeq > 1;
  const canShowMore = overs.length > shown || moreOnServer;

  async function viewMore() {
    const next = shown + FEED_MORE_OVERS;
    setShown(next);
    if (overs.length >= next || !moreOnServer) return;
    setLoading(true);
    setError(null);
    try {
      const since = Math.max(0, firstSeq - FEED_LOOKBACK);
      const { balls: fetched } = await api(`/api/matches/${matchId}/balls?since=${since}`);
      const earlier = fetched.filter((b) => b.seq < firstSeq);
      if (earlier.length === 0) setExhausted(true);
      setOlder((prev) => [...earlier, ...prev]);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="feed" aria-labelledby="feed-title">
      <h2 id="feed-title">Ball by ball</h2>
      {overs.length === 0 ? (
        <p className="muted">No balls yet.</p>
      ) : (
        <ol className="feed-list">
          {overs.slice(0, shown).map((o) => (
            <li key={o.key} className="feed-over">
              <h3 className="feed-over-title">
                Over {o.over + 1} <span className="muted">· innings {o.innings}</span>
              </h3>
              <ol className="feed-over-balls">
                {o.balls.map((b) => (
                  <li
                    key={b.seq}
                    className={`feed-item feed-item-${ballChip(b).kind}`}
                    data-seq={b.seq}
                  >
                    <span className="feed-label">{b.label}</span>
                    <BallChip ball={b} />
                    <BallCommentary ball={b} matchId={matchId} token={token} />
                  </li>
                ))}
              </ol>
            </li>
          ))}
        </ol>
      )}
      {error && (
        <p className="muted" role="alert">
          Couldn&apos;t load earlier commentary. {error}
        </p>
      )}
      {(canShowMore || shown > FEED_FIRST_OVERS) && (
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
          {shown > FEED_FIRST_OVERS && (
            <button
              type="button"
              className="link-button"
              onClick={() => setShown(FEED_FIRST_OVERS)}
            >
              Show less
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** "Caught up: N missed balls" after a reconnect; hides itself or can be dismissed. */
export function CaughtUpBanner({ caughtUp }) {
  const [dismissedAt, setDismissedAt] = useState(null);

  useEffect(() => {
    if (!caughtUp) return undefined;
    const timer = setTimeout(() => setDismissedAt(caughtUp.at), BANNER_MS);
    return () => clearTimeout(timer);
  }, [caughtUp]);

  if (!caughtUp || dismissedAt === caughtUp.at) return null;
  const n = caughtUp.count;
  return (
    <div className="banner" role="status">
      <span>
        Back online — caught up on {n} missed ball{n === 1 ? '' : 's'}.
      </span>
      <button type="button" className="link-button" onClick={() => setDismissedAt(caughtUp.at)}>
        Dismiss
      </button>
    </div>
  );
}

/** Polite, throttled screen-reader announcement of the score. */
export function ScoreAnnouncer({ score }) {
  const text = useThrottledValue(scoreAnnouncement(score), ANNOUNCE_EVERY_MS);
  return (
    <p className="visually-hidden" aria-live="polite" aria-atomic="true" data-testid="announcer">
      {text}
    </p>
  );
}

/**
 * The whole match centre for one feed from useMatchSocket. `aside` replaces the ball feed in the
 * second column (the match page puts its tabs there); `notices` sits under the title; `below`
 * goes under the recent overs (the innings summaries).
 */
/** A new innings or cycle remounts Recent overs, so it starts collapsed again. */
function recentKey(match, balls) {
  const latest = latestBallOfInnings(match, balls);
  return `${match.cycle}-${latest?.innings ?? match.currentInnings + 1}`;
}

export function MatchCentre({ feed, playback, toss, aside, notices, below }) {
  const score = currentScore(feed.match, feed.balls);
  return (
    <div className="match-centre">
      <CaughtUpBanner caughtUp={feed.caughtUp} />
      <Stadium feed={feed} score={score} playback={playback} toss={toss} />
      <div className="match-centre-top">
        <h1>{feed.match.title}</h1>
        <ConnectionPill status={feed.status} />
      </div>
      {tossResult(feed.match) && <p className="toss-result">{tossResult(feed.match)}.</p>}
      {notices}
      {feed.match.result && <p className="result card">{feed.match.result}</p>}
      <div className="match-centre-grid">
        <div className="match-centre-main">
          <RecentOvers
            key={recentKey(feed.match, feed.balls)}
            match={feed.match}
            balls={feed.balls}
          />
          {below}
        </div>
        <div className="match-centre-aside">{aside ?? <BallFeed balls={feed.balls} />}</div>
      </div>
      {!tossOpen(feed.match) && <ScoreAnnouncer score={score} />}
    </div>
  );
}
