import { useCallback, useEffect, useRef, useState } from 'react';
import { createPlayback, IDLE, presentFeed } from '../match/playback.js';

/**
 * Holds each ball's result until its video has played (see match/playback.js). Give the socket
 * `onMessage`; `deliver` then gets the same messages when it is their time. `present(feed)` hides
 * the balls still being played, and `scene` is the clip to show now.
 */
export function usePlayback(matchId, deliver) {
  const [state, setState] = useState({ matchId, view: IDLE });
  const deliverRef = useRef(deliver);
  const player = useRef(null);

  useEffect(() => {
    deliverRef.current = deliver;
  });

  useEffect(() => {
    const p = createPlayback({
      deliver: (msg) => deliverRef.current(msg),
      onChange: (view) => setState({ matchId, view }),
      isHidden: () => document.hidden,
    });
    player.current = p;
    const onVisibility = () => document.hidden && p.hide();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      p.dispose();
    };
  }, [matchId]);

  const view = state.matchId === matchId ? state.view : IDLE;
  return {
    scene: view.scene,
    present: (feed) => presentFeed(feed, view),
    onMessage: useCallback((msg) => player.current?.receive(msg), []),
    onEnded: useCallback((key) => player.current?.ended(key), []),
    onNoVideo: useCallback((key) => player.current?.useClock(key), []),
  };
}
