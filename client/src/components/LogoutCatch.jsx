import { useEffect, useRef, useState } from 'react';
import { clipSrc } from '../match/clips.js';

/** The video gives way to the app if it has not started by then (offline, slow network). */
export const START_MS = 3000;

/** Not for people who asked for less motion: they are simply logged out. */
export const showsLogoutCatch = () =>
  !window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

/**
 * "Caught out": the catch video over the whole app, with a goodbye on the stadium's big screen.
 * Only a farewell: the user is already logged out when it starts. Skip and Escape end it early.
 */
export function LogoutCatch({ name, onDone }) {
  const [src] = useState(() => clipSrc('caught', 'red')); // must not change while it plays
  const [playing, setPlaying] = useState(false);
  const skipRef = useRef(null);

  useEffect(() => {
    skipRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onDone();
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onDone]);

  useEffect(() => {
    if (playing) return undefined;
    const timer = setTimeout(onDone, START_MS);
    return () => clearTimeout(timer);
  }, [playing, onDone]);

  return (
    <div className="intro" role="dialog" aria-modal="true" aria-label="You are logged out">
      <div className={playing ? 'catch catch-playing' : 'catch'}>
        <video
          className="intro-video"
          src={src}
          autoPlay
          muted
          playsInline
          aria-hidden="true"
          onPlaying={() => setPlaying(true)}
          onEnded={onDone}
          onError={onDone}
        />
        <div className="catch-board">
          <p className="catch-name">{name ? `Goodbye, ${name}` : 'Goodbye'}</p>
          <p className="catch-out">Logged out</p>
          <p className="catch-note">See you next innings!</p>
        </div>
      </div>
      <button ref={skipRef} type="button" className="intro-skip" onClick={onDone}>
        Skip
      </button>
    </div>
  );
}
