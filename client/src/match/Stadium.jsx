import { useEffect, useState } from 'react';
import { useCrowd } from '../audio/useCrowd.js';
import { ballChip, latestBallOfInnings, thisOver } from './score.js';
import { BREAK_LABELS, clipSrc, hasVideo, preloadClips } from './clips.js';

const TICK_MS = 250;

const reducedMotion = () =>
  Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

/** One clip, once. Its last frame stays until the next clip replaces it. */
function Clip({ scene, onEnded, onNoVideo }) {
  const [src] = useState(() => clipSrc(scene.type)); // must not change while it plays
  return (
    <video
      className="stadium-video"
      src={src}
      autoPlay
      muted
      loop={scene.loop}
      playsInline
      aria-hidden="true"
      data-testid="clip"
      data-clip={scene.type}
      onEnded={() => onEnded(scene.key)}
      onError={() => onNoVideo(scene.key)}
    />
  );
}

/** Whole seconds from `from` (or now, if later) until `at`, ticking. */
function useSecondsLeft(from, at) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return Math.max(0, Math.ceil((at - Math.max(now, from)) / 1000));
}

function Countdown({ scene, finished }) {
  const seconds = useSecondsLeft(scene.startedAt, scene.playEndsAt);
  const label = BREAK_LABELS[scene.type] ?? (finished ? 'Match over' : 'Next ball in');
  return (
    <div className={`board-timer${scene.isBreak ? ' board-timer-break' : ''}`} data-testid="timer">
      <span>{label}</span>
      <strong>{seconds}s</strong>
      <span
        className="board-timer-bar"
        key={scene.key}
        style={{ animationDuration: `${scene.playEndsAt - scene.startedAt}ms` }}
        aria-hidden="true"
      />
    </div>
  );
}

function Timer({ scene, match, live }) {
  if (scene) return <Countdown scene={scene} finished={match.status === 'completed'} />;
  const text = !live ? 'No live feed' : match.status === 'completed' ? 'Match over' : 'Next ball';
  return (
    <div className="board-timer" data-testid="timer">
      <span>{text}</span>
    </div>
  );
}

/** The scoreboard, laid out as a grid on the stadium's screen. */
export function Scoreboard({ score, match, balls, scene, live }) {
  const batter = latestBallOfInnings(match, balls)?.batterScore;
  return (
    <section className="stadium-board" aria-labelledby="scoreboard-title">
      <h2 id="scoreboard-title" className="board-head">
        {match.result ?? score.battingTeam} <span>Innings {score.innings}</span>
      </h2>
      <p className="board-score" data-testid="score">
        {/* A new key replays the pop each time the score changes. */}
        <span className="board-runs" key={`${score.runs}/${score.wickets}`}>
          {score.runs}/{score.wickets}
        </span>
        <span className="board-overs"> ({score.overs} ov)</span>
      </p>
      <dl className="board-cell">
        <dt>Run rate</dt>
        <dd data-testid="run-rate">{score.runRate.toFixed(2)}</dd>
      </dl>
      <dl className="board-cell">
        <dt>{score.target === null ? 'Overs' : `Target ${score.target}`}</dt>
        <dd>
          {score.target === null ? match.maxOvers : `Need ${score.need} off ${score.ballsLeft}`}
        </dd>
      </dl>
      <dl className="board-cell">
        <dt>Striker</dt>
        <dd>
          <span data-testid="striker">{score.striker ?? '—'}</span>
          {batter && ` ${batter.runs} (${batter.balls})`}
        </dd>
      </dl>
      <dl className="board-cell">
        <dt>Bowler</dt>
        <dd data-testid="bowler">{score.bowler ?? '—'}</dd>
      </dl>
      <dl className="board-cell board-side">
        <dt>Bowling</dt>
        <dd>{score.bowlingTeam}</dd>
      </dl>
      {/* Recent overs below lists the same balls for screen readers. */}
      <div className="board-over" aria-hidden="true">
        <span className="board-over-label">This over</span>
        {thisOver(match, balls)
          .slice(-9)
          .map((b) => {
            const chip = ballChip(b);
            return (
              <span key={b.seq} className={`board-ball board-ball-${chip.kind}`}>
                {chip.text}
              </span>
            );
          })}
      </div>
      <Timer scene={scene} match={match} live={live} />
    </section>
  );
}

const DISCLAIMER =
  'Disclaimer: this is not a live match. Teams, players and scores are simulated. ' +
  'Krikbuzz is a fan prediction app, made for entertainment only.';

/** Runs across under the stadium; the second copy makes the loop seamless. */
export function Disclaimer() {
  return (
    <p className="disclaimer">
      <span className="disclaimer-track">
        <span>{DISCLAIMER}</span>
        <span aria-hidden="true">{DISCLAIMER}</span>
      </span>
    </p>
  );
}

const CONFETTI = Array.from({ length: 18 }, (_, i) => i);

/** Celebrates the ball whose result has just been shown; plain balls get nothing. */
function Flash({ ball }) {
  const kind = ball && ballChip(ball).kind;
  if (!['four', 'six', 'wicket'].includes(kind)) return null;
  return (
    <span className={`stadium-flash stadium-flash-${kind}`} aria-hidden="true">
      {kind !== 'wicket' && CONFETTI.map((i) => <i key={i} style={{ '--i': i }} />)}
    </span>
  );
}

/** The current ball's video with the scoreboard on the stadium screen, and the disclaimer. */
export function Stadium({ feed, score, playback }) {
  const { scene, onEnded, onNoVideo } = playback;
  useCrowd(scene);
  const [still] = useState(reducedMotion);
  const [last, setLast] = useState(scene && hasVideo(scene.type) ? scene : null);
  if (scene && hasVideo(scene.type) && scene.key !== last?.key) setLast(scene); // its last frame stays between balls

  useEffect(() => {
    if (!still) preloadClips();
  }, [still]);
  // Nothing will report the end of a missing or repeating video: these scenes go by the clock.
  const key = scene?.key;
  const byClock = still || Boolean(scene && (scene.loop || !hasVideo(scene.type)));
  useEffect(() => {
    if (byClock && key) onNoVideo(key);
  }, [byClock, key, onNoVideo]);

  const clip = scene && hasVideo(scene.type) ? scene : last;
  const latest = feed.balls.at(-1);
  return (
    <div className="stadium">
      <div className="stadium-field">
        <div className="stadium-screen" style={{ backgroundImage: 'url(/clips/stadium.jpg)' }}>
          {clip && !still && (
            <Clip key={clip.key} scene={clip} onEnded={onEnded} onNoVideo={onNoVideo} />
          )}
          <p className="stadium-mini" aria-hidden="true">
            {`${score.runs}/${score.wickets}`}
            <small>{`${score.overs} ov`}</small>
          </p>
        </div>
        <Scoreboard
          score={score}
          match={feed.match}
          balls={feed.balls}
          scene={scene}
          live={feed.status === 'live'}
        />
      </div>
      <Flash key={latest?.seq} ball={latest} />
      <Disclaimer />
    </div>
  );
}
