import { useEffect, useState } from 'react';
import { playSound, useSoundOn } from '../audio/sound.js';

const reducedMotion = () =>
  Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

/**
 * Fills the home page between header and footer with a repeating video of a helicopter holding a
 * blank Krikbuzz board; `children` appear on the board.
 */
export function HomeStage({ children }) {
  const [still, setStill] = useState(reducedMotion);
  const soundOn = useSoundOn();
  useEffect(
    () => (soundOn ? playSound('helicopter', { loop: true, volume: 0.5 }) : undefined),
    [soundOn],
  );
  return (
    <div className="home-stage">
      <div className="home-scene">
        {still ? (
          <img className="home-video" src="/clips/home.jpg" alt="" />
        ) : (
          <video
            className="home-video"
            src="/clips/home.mp4"
            poster="/clips/home.jpg"
            autoPlay
            loop
            muted
            playsInline
            aria-hidden="true"
            data-testid="home-video"
            onError={() => setStill(true)}
          />
        )}
        <div className="home-board">{children}</div>
      </div>
    </div>
  );
}
