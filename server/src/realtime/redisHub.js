import { EventEmitter } from 'node:events';

/**
 * The hub over Redis pub/sub, for running several server instances.
 *
 * publish(matchId, json) publishes to the channel "<prefix>match:<matchId>". Every instance
 * (the publisher included) subscribes to the channels of matches its sockets watch and fans each
 * message out to them, so a message reaches every socket exactly once, whichever instance
 * produced it.
 *
 * Same interface as the local hub. subscribe() returns unsubscribe(), with
 * `unsubscribe.ready`: a promise that resolves once Redis has confirmed the subscription.
 * Callers that read history after subscribing wait for it, so nothing published after "ready"
 * can be missed.
 */
export function createRedisHub({ client, subscriber, prefix = '', log = console }) {
  const local = new EventEmitter();
  local.setMaxListeners(0);
  const channels = new Map(); // matchId -> { count, ready }
  const channelOf = (matchId) => `${prefix}match:${matchId}`;

  return {
    publish(matchId, json) {
      client.publish(channelOf(matchId), json).catch((err) => {
        log.error(`[redis hub] publish to ${matchId} failed: ${err.message}`);
      });
    },

    subscribe(matchId, handler) {
      local.on(matchId, handler);
      let entry = channels.get(matchId);
      if (!entry) {
        const listener = (json) => local.emit(matchId, json);
        entry = {
          count: 0,
          listener,
          ready: subscriber
            .subscribe(channelOf(matchId), listener)
            .catch((err) => log.error(`[redis hub] subscribe ${matchId} failed: ${err.message}`)),
        };
        channels.set(matchId, entry);
      }
      entry.count += 1;

      let done = false;
      const unsubscribe = () => {
        if (done) return;
        done = true;
        local.off(matchId, handler);
        entry.count -= 1;
        if (entry.count === 0 && channels.get(matchId) === entry) {
          channels.delete(matchId);
          // After the SUBSCRIBE finished, so the two never race. Only this entry's listener is
          // removed: if the match was re-subscribed meanwhile, the new listener stays (Redis is
          // only told to UNSUBSCRIBE once no listener is left on the channel).
          entry.ready
            .then(() => subscriber.unsubscribe(channelOf(matchId), entry.listener))
            .catch((err) => log.error(`[redis hub] unsubscribe ${matchId} failed: ${err.message}`));
        }
      };
      unsubscribe.ready = entry.ready;
      return unsubscribe;
    },
  };
}
