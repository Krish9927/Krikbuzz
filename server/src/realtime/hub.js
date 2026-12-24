import { EventEmitter } from 'node:events';

/**
 * Pub/sub per match, inside one process. Messages are JSON strings, so the Redis hub
 * (redisHub.js) can replace this one without changing callers.
 * Interface: publish(matchId, json), subscribe(matchId, handler) -> unsubscribe(), where
 * unsubscribe.ready resolves once messages are flowing (at once here).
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
      const unsubscribe = () => emitter.off(matchId, handler);
      unsubscribe.ready = Promise.resolve();
      return unsubscribe;
    },
  };
}

let hub = createLocalHub();

export const getHub = () => hub;
export const setHub = (next) => {
  hub = next;
};
