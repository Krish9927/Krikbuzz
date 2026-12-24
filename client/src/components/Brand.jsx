import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CricketBall } from './CricketBall.jsx';
import { INTRO_DONE, shouldShowIntro } from './KrikbuzzIntro.jsx';

/**
 * Counts the plays of the header's collision: one when the page loads (after the intro, if that
 * is showing; 0 until then) and one for each call of `play`.
 */
export function useCollision() {
  const [run, setRun] = useState(() => (shouldShowIntro() ? 0 : 1));
  const play = useCallback(() => setRun((n) => n + 1), []);
  useEffect(() => {
    window.addEventListener(INTRO_DONE, play);
    return () => window.removeEventListener(INTRO_DONE, play);
  }, [play]);
  return [run, play];
}

/** Two balls collide and the name pops out between them. */
function CollidingName({ run }) {
  return (
    // A new key restarts the CSS animations.
    <span key={run} className={run ? 'brand-stage brand-play' : 'brand-stage'}>
      <span className="brand-name">
        Krikbuzz <span className="brand-live">Live</span>
      </span>
      {run > 0 && (
        <span className="brand-balls" aria-hidden="true">
          <CricketBall colour="red" className="brand-ball" />
          <CricketBall colour="white" className="brand-ball brand-ball-right" />
          <span className="brand-flash" />
        </span>
      )}
    </span>
  );
}

/** Three stumps and two bails at the left of the header: the link home, and it replays the show. */
export function Brand({ onPlay }) {
  return (
    <Link to="/" className="brand" aria-label="Krikbuzz Live" onClick={onPlay}>
      <svg className="brand-stumps" viewBox="0 0 32 40" aria-hidden="true">
        <g fill="#f1d9a7">
          <rect x="3" y="6" width="5" height="34" rx="2" />
          <rect x="13.5" y="6" width="5" height="34" rx="2" />
          <rect x="24" y="6" width="5" height="34" rx="2" />
        </g>
        <g fill="var(--gold)">
          <rect x="4" y="2" width="11" height="4" rx="2" />
          <rect x="17" y="2" width="11" height="4" rx="2" />
        </g>
      </svg>
    </Link>
  );
}

/** The collision in the empty middle of the header. A click plays it again. */
export function HeaderShow({ run, onPlay }) {
  return (
    <div className="header-show">
      {run > 0 && (
        <button
          type="button"
          className="header-replay"
          aria-label="Replay the Krikbuzz Live animation"
          onClick={onPlay}
        >
          <CollidingName run={run} />
        </button>
      )}
    </div>
  );
}
