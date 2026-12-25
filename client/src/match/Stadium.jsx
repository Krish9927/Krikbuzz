import { useEffect, useState } from 'react';
import { useCrowd } from '../audio/useCrowd.js';
import { ballChip, latestBallOfInnings, thisOver } from './score.js';
import { BREAK_LABELS, clipSrc, hasVideo, preloadClips, preloadToss } from './clips.js';
import { useSecondsLeft } from '../hooks/useSecondsLeft.js';
import { battingKit, tossOpen } from './toss.js';
import { Shirt, TossBoard } from './TossBoard.jsx';

const reducedMotion = () =>
  Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

/** Sets the speed of a video, also for when its file has loaded (loading resets it). */
const atRate = (rate) => (video) => {
  if (!video) return;
  video.defaultPlaybackRate = rate;
  video.playbackRate = rate;
};

/** One clip, once. Its last frame stays until the next clip replaces it. */
function Clip({ scene, onProgress, onEnded, onNoVideo }) {
  const rate = scene.rate ?? 1;
  const [src] = useState(() => clipSrc(scene.type, scene.kit)); // must not change while it plays
  return (
    <video
      ref={atRate(rate)}
      className="stadium-video"
      src={src}
      autoPlay
      muted
      loop={scene.loop}
      playsInline
      aria-hidden="true"
      data-testid="clip"
      data-clip={scene.type}
      data-kit={scene.kit}
      onTimeUpdate={(e) =>
        !scene.loop && onProgress(scene.key, (e.currentTarget.currentTime * 1000) / rate)
      }
      onEnded={() => onEnded(scene.key)}
      onError={() => onNoVideo(scene.key)}
    />
  );
}

/** A break, the winners or the toss, small in a corner: play goes on behind it. */
function Overlay({ overlay, still }) {
  const [src] = useState(() => clipSrc(overlay.type, overlay.kit));
  return (
    <figure className="stadium-overlay" data-testid="overlay" data-clip={overlay.type}>
      {!still && (
        <video src={src} autoPlay muted loop={overlay.loop} playsInline aria-hidden="true" />
      )}
      <figcaption role="status">{overlay.text ?? BREAK_LABELS[overlay.type]}</figcaption>
    </figure>
  );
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
        <Shirt kit={battingKit(match)} />
        <b>{match.result ?? score.battingTeam}</b> <span>Innings {score.innings}</span>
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

/**
 * The current ball's video with the scoreboard on the stadium screen, and the disclaimer. Before
 * the first ball: the toss, first the board to call it on, then its video.
 */
export function Stadium({ feed, score, playback, toss }) {
  const { scene, overlay, onProgress, onEnded, onNoVideo } = playback;
  useCrowd(scene);
  useCrowd(overlay);
  const [still] = useState(reducedMotion);
  const kit = battingKit(feed.match);
  const tossing = tossOpen(feed.match);
  const tossNext = Boolean(feed.match.next); // its toss is called now, and shown in the overlay
  // With no clip to show, the players wait on the field.
  const idle = { key: `idle-${kit}`, type: 'idle', kit, loop: true };
  const now = scene && (hasVideo(scene.type) ? scene : idle);
  const [last, setLast] = useState(now);
  if (now && now.key !== last?.key) setLast(now); // its last frame stays between balls

  useEffect(() => {
    if (still) return;
    if (tossing || tossNext) preloadToss();
    if (!tossing) preloadClips(kit);
  }, [still, tossing, tossNext, kit]);
  // Nothing will report the end of a missing or repeating video: these scenes go by the clock.
  const key = scene?.key;
  const byClock = still || Boolean(scene && (scene.loop || !hasVideo(scene.type)));
  useEffect(() => {
    if (byClock && key) onNoVideo(key);
  }, [byClock, key, onNoVideo]);

  const flipping = scene?.type === 'toss';
  const clip = tossing && !scene ? null : (now ?? last ?? idle);
  const ground = tossing ? '/clips/toss.jpg' : `/clips/${kit}/idle.jpg`;
  const latest = feed.balls.at(-1);
  return (
    <div
      className={`stadium${tossing ? ' stadium-toss' : ''}${flipping && !still ? ' stadium-flip' : ''}`}
    >
      <div className="stadium-field">
        <div className="stadium-screen" style={{ backgroundImage: `url(${ground})` }}>
          {clip && !still && (
            <Clip
              key={clip.key}
              scene={clip}
              onProgress={onProgress}
              onEnded={onEnded}
              onNoVideo={onNoVideo}
            />
          )}
          {overlay && <Overlay key={overlay.key} overlay={overlay} still={still} />}
          <p className="stadium-mini" aria-hidden="true">
            {`${score.runs}/${score.wickets}`}
            <small>{`${score.overs} ov`}</small>
          </p>
        </div>
        {tossing ? (
          <TossBoard
            key={feed.match.cycle}
            match={feed.match}
            toss={toss}
            live={feed.status === 'live'}
            flipping={flipping}
          />
        ) : (
          <Scoreboard
            score={score}
            match={feed.match}
            balls={feed.balls}
            scene={scene}
            live={feed.status === 'live'}
          />
        )}
      </div>
      <Flash key={latest?.seq} ball={tossing ? null : latest} />
      <Disclaimer />
    </div>
  );
}
