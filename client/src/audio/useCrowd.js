import { useEffect, useRef } from 'react';
import { playSound, preloadSound, useSoundOn } from './sound.js';

/**
 * The clips the crowd cheers, and when (ms into the clip): as the video shows the result, not
 * before, so the sound gives nothing away.
 */
export const CHEER_AT_MS = {
  toss: 3300,
  four: 2500,
  five: 3200,
  six: 2500,
  noball: 2500,
  wicket: 2500,
  caught: 3200,
  lbw: 2500,
  runout: 3200,
  stumped: 2500,
  hattrick: 2500,
  batwin: 0,
  bowlwin: 0,
};
const VOLUME = 0.8;
/** The next ball quietens the crowd over this long. */
const NEXT_BALL_FADE_MS = 2000;

/**
 * Cheers one clip at a time; a match uses it twice, for the play and for the small overlay.
 * Crowd noise for fours, fives, sixes, no-balls, wickets, wins and the toss, while sound is on.
 */
export function useCrowd(scene) {
  const on = useSoundOn();
  const stop = useRef(null);
  const { key, type, isBreak, startedAt, rate = 1 } = scene ?? {};

  useEffect(() => {
    if (!on) return undefined;
    preloadSound('celebration');
    return () => stop.current?.(); // muted, or left the match
  }, [on]);

  useEffect(() => {
    if (!on || !key) return undefined;
    if (!isBreak) stop.current?.(NEXT_BALL_FADE_MS);
    const at = CHEER_AT_MS[type];
    if (at === undefined) return undefined;
    const timer = setTimeout(
      () => {
        stop.current?.();
        stop.current = playSound('celebration', { volume: VOLUME });
      },
      Math.max(0, startedAt + at / rate - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [on, key, type, isBreak, startedAt, rate]);
}
