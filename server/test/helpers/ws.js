import { once } from 'node:events';
import WebSocket from 'ws';
import { createApp } from '../../src/app.js';
import { attachWebSocket } from '../../src/realtime/wsServer.js';

/** A real HTTP server on a random port with the WebSocket hub attached. */
export async function startWsServer(options) {
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const hub = attachWebSocket(server, options);
  const base = `ws://127.0.0.1:${server.address().port}`;
  return {
    hub,
    base,
    url: `${base}/ws`,
    async close() {
      await hub.close();
      await new Promise((r) => server.close(r));
    },
  };
}

/** A ws client that records every message and can wait for a condition on them. */
export function connect(url, query = {}, wsOptions) {
  const ws = new WebSocket(`${url}?${new URLSearchParams(query)}`, wsOptions);
  const messages = [];
  const waiters = new Set();
  let closed = null;

  const check = () => {
    for (const w of waiters) {
      if (w.pred(messages, closed)) {
        waiters.delete(w);
        clearTimeout(w.timer);
        w.resolve(messages);
      }
    }
  };
  ws.on('message', (data) => {
    messages.push(JSON.parse(data));
    check();
  });
  ws.on('close', (code) => {
    closed = { code };
    check();
  });
  ws.on('error', () => {});

  return {
    ws,
    messages,
    get closed() {
      return closed;
    },
    waitFor(pred, ms = 5000, label = 'condition') {
      return new Promise((resolve, reject) => {
        const w = { pred, resolve };
        w.timer = setTimeout(() => {
          waiters.delete(w);
          reject(new Error(`Timed out waiting for ${label}; got ${messages.length} messages`));
        }, ms);
        waiters.add(w);
        check();
      });
    },
    waitClose(ms = 5000) {
      return this.waitFor((_m, c) => c !== null, ms, 'close').then(() => closed);
    },
    close() {
      ws.close();
    },
  };
}

export const ballsOf = (messages) => messages.filter((m) => m.type === 'ball');
export const seqsOf = (messages) => ballsOf(messages).map((m) => m.ball.seq);
export const isLive = (messages) => messages.some((m) => m.type === 'live');
