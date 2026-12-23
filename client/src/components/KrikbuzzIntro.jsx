import { useCallback, useEffect, useRef, useState } from 'react';
import { CricketBall } from './CricketBall.jsx';

// The intro plays once per browser tab (sessionStorage), when the app starts.
// Put krikbuzz-intro.mp4 in client/public/. Until it is there (or if it fails to play), a short
// built-in animation shows instead.
/** Window event sent when the intro has ended. */
export const INTRO_DONE = 'krikbuzz-intro-done';
export const INTRO_KEY = 'krikbuzz-intro-seen';
export const INTRO_VIDEO = '/krikbuzz-intro.mp4';
/**
 * The built-in animation's length, and how long a video may take to START. Once it plays, it
 * always plays to its end (or until Skip): no time limit cuts it short.
 */
export const FALLBACK_MS = 3400;
export const VIDEO_START_MS = 5000;

function seenThisTab() {
  try {
    return sessionStorage.getItem(INTRO_KEY) === '1';
  } catch {
    return false; // storage blocked (some private windows): show it, it is short
  }
}

function markSeen() {
  try {
    sessionStorage.setItem(INTRO_KEY, '1');
  } catch {
    // Private mode: it may show again next load.
  }
}

/** Should the intro play? Not twice in a tab, not for reduced motion, not in tests. */
export function shouldShowIntro(win = window) {
  if (import.meta.env.MODE === 'test') return false;
  const reduced = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  return !reduced && !seenThisTab();
}

const SPARKS = Array.from({ length: 14 }, (_, i) => i);

/** Built-in intro: a red and a white ball collide, and the name bursts out of the impact. */
function FallbackIntro() {
  return (
    <div className="intro-fallback" aria-hidden="true">
      <CricketBall colour="red" className="intro-ball" />
      <CricketBall colour="white" className="intro-ball intro-ball-right" />
      <span className="intro-flash" />
      <span className="intro-ring" />
      {SPARKS.map((i) => (
        <span
          key={i}
          className="intro-spark"
          style={{ '--angle': `${(i * 360) / SPARKS.length + 8}deg`, '--far': i % 2 ? 1 : 0.65 }}
        />
      ))}
      <div className="intro-title">
        <p className="intro-brand">
          Krikbuzz <span>Live</span>
        </p>
        <p className="intro-tagline">Every ball. As it happens.</p>
      </div>
    </div>
  );
}

/**
 * Plays the Krikbuzz intro over the app the first time it starts in a tab, then gets out of the
 * way. Skip button and Escape end it early.
 */
export default function KrikbuzzIntro({ children, show: forced }) {
  const [show, setShow] = useState(() => forced ?? shouldShowIntro());
  const [mode, setMode] = useState('video'); // 'video' | 'playing' | 'fallback'
  const skipRef = useRef(null);

  const finish = useCallback(() => {
    markSeen();
    setShow(false);
    window.dispatchEvent(new Event(INTRO_DONE));
  }, []);

  // Keyboard: Skip gets focus, Escape skips. The page underneath does not scroll meanwhile.
  useEffect(() => {
    if (!show) return undefined;
    skipRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && finish();
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [show, finish]);

  // The built-in animation ends after it has fully played. A video that has not started within
  // VIDEO_START_MS (missing, blocked, slow network) gives way to the built-in animation. A video
  // that is playing has no limit: it runs to its last frame.
  useEffect(() => {
    if (!show || mode === 'playing') return undefined;
    const timer =
      mode === 'fallback'
        ? setTimeout(finish, FALLBACK_MS)
        : setTimeout(() => setMode('fallback'), VIDEO_START_MS);
    return () => clearTimeout(timer);
  }, [show, mode, finish]);

  return (
    <>
      {children}
      {show && (
        <div className="intro" role="dialog" aria-modal="true" aria-label="Krikbuzz intro">
          {mode !== 'fallback' ? (
            <video
              className="intro-video"
              src={INTRO_VIDEO}
              autoPlay
              muted
              playsInline
              onPlaying={() => setMode('playing')}
              onEnded={finish}
              onError={() => setMode('fallback')}
            />
          ) : (
            <FallbackIntro />
          )}
          <button ref={skipRef} type="button" className="intro-skip" onClick={finish}>
            Skip
          </button>
        </div>
      )}
    </>
  );
}
