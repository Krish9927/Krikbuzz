import { useEffect, useState } from 'react';
import { ballChip, currentScore, describeBall, scoreAnnouncement, thisOver } from './score.js';
import { useThrottledValue } from '../hooks/useThrottledValue.js';

const FEED_SIZE = 60;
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

export function Scoreboard({ score }) {
  return (
    <section className="scoreboard card" aria-labelledby="scoreboard-title">
      <h2 id="scoreboard-title" className="scoreboard-team">
        {score.battingTeam} <span className="muted">· innings {score.innings}</span>
      </h2>
      <p className="scoreboard-score" data-testid="score">
        {score.runs}/{score.wickets}
        <span className="scoreboard-overs"> ({score.overs} ov)</span>
      </p>
      <dl className="scoreboard-stats">
        <div>
          <dt>Run rate</dt>
          <dd data-testid="run-rate">{score.runRate.toFixed(2)}</dd>
        </div>
        {score.target !== null && (
          <div>
            <dt>Target</dt>
            <dd>
              {score.target} · need {score.need} off {score.ballsLeft}
            </dd>
          </div>
        )}
        <div>
          <dt>Striker</dt>
          <dd data-testid="striker">{score.striker ?? '—'}</dd>
        </div>
        <div>
          <dt>Bowler</dt>
          <dd data-testid="bowler">{score.bowler ?? '—'}</dd>
        </div>
      </dl>
    </section>
  );
}

/** True when the over's last legal ball has been bowled. */
const overDone = (balls) => {
  const last = balls.at(-1);
  return Boolean(last?.isLegal && last.ballInOver === 6);
};

export function ThisOver({ balls }) {
  return (
    <section className="this-over card" aria-labelledby="this-over-title">
      <h2 id="this-over-title">This over</h2>
      {balls.length === 0 ? (
        <p className="muted">Waiting for the first ball…</p>
      ) : (
        <>
          <ol className="chips" aria-label={`Over ${balls[0].over + 1}`}>
            {balls.map((b) => (
              <li key={b.seq}>
                <BallChip ball={b} />
              </li>
            ))}
          </ol>
          {overDone(balls) && (
            <p className="over-break muted" data-testid="over-break">
              End of over {balls[0].over + 1} · short break before the next one
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function BallFeed({ balls }) {
  const newestFirst = balls.slice(-FEED_SIZE).reverse();
  return (
    <section className="feed" aria-labelledby="feed-title">
      <h2 id="feed-title">Ball by ball</h2>
      {newestFirst.length === 0 ? (
        <p className="muted">No balls yet.</p>
      ) : (
        <ol className="feed-list">
          {newestFirst.map((b) => (
            <li key={b.seq} className="feed-item" data-seq={b.seq}>
              <span className="feed-label">{b.label}</span>
              <BallChip ball={b} />
              <p className={b.commentary ? 'feed-text' : 'feed-text muted'}>
                {b.commentary?.text ?? describeBall(b)}
              </p>
            </li>
          ))}
        </ol>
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
 * second column (the match page puts its tabs there); `notices` sits under the banner; `below`
 * goes under this over (the innings summaries).
 */
export function MatchCentre({ feed, aside, notices, below }) {
  const score = currentScore(feed.match, feed.balls);
  return (
    <div className="match-centre">
      <div className="match-centre-top">
        <h1>{feed.match.title}</h1>
        <ConnectionPill status={feed.status} />
      </div>
      <CaughtUpBanner caughtUp={feed.caughtUp} />
      {notices}
      {feed.match.result && <p className="result card">{feed.match.result}</p>}
      <div className="match-centre-grid">
        <div className="match-centre-main">
          <Scoreboard score={score} />
          <ThisOver balls={thisOver(feed.match, feed.balls)} />
          {below}
        </div>
        <div className="match-centre-aside">{aside ?? <BallFeed balls={feed.balls} />}</div>
      </div>
      <ScoreAnnouncer score={score} />
    </div>
  );
}
