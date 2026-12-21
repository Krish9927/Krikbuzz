import { EventEmitter } from 'node:events';

/**
 * Pub/sub per match. Messages are JSON strings so a Redis-backed hub can replace this
 * one without changing callers.
 * Interface: publish(matchId, json), subscribe(matchId, handler) -> unsubscribe().
 */
export function createLocalHub() {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0); // one listener per connected client

  return {
    publish(matchId, json) {
      emitter.emit(matchId, json);
    },
    subscribe(matchId, handler) {
      emitter.on(matchId, handler);
      return () => emitter.off(matchId, handler);
    },
  };
}

let hub = createLocalHub();

export const getHub = () => hub;
export const setHub = (next) => {
  hub = next;
};
