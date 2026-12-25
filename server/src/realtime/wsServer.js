import { WebSocketServer, WebSocket } from 'ws';
import { Match } from '../models/Match.js';
import { allBallsSince, ballsBetween, parseSince } from '../lib/balls.js';
import { matchSummary } from '../lib/matches.js';
import { verifyToken } from '../lib/auth.js';
import { getHub } from './hub.js';
import { createRingBuffer } from './ringBuffer.js';

export const WS_PATH = '/ws';
export const CLOSE_CODES = { BAD_REQUEST: 4400, UNAUTHORIZED: 4401, NOT_FOUND: 4404 };

/** Sends unless the client is closed or too far behind; a slow client is cut off. */
export function safeSend(ws, data, maxBuffered) {
  if (ws.readyState !== WebSocket.OPEN) return false;
  if (ws.bufferedAmount > maxBuffered) {
    ws.terminate(); // it can reconnect with ?since=<last seq> and catch up
    return false;
  }
  ws.send(data);
  return true;
}

/**
 * Live ball feed at /ws?matchId=<id>&since=<seq>[&token=<jwt>].
 *
 * Server -> client messages (JSON):
 *   { type: "hello", matchId, since, match, serverTs }  first message
 *   { type: "ball", seq, ball, replay: true, serverTs }  catch-up ball (from buffer or DB)
 *   { type: "live", lastSeq, source }                    catch-up done; live from here on
 *   { type: "ball", seq, ball, match, scenes, overlay?, serverTs }  live ball
 *   { type: "cycle", match, overlay? }                   the next match started
 *   { type: "toss", match, scenes | overlay }            the toss result and its video
 *   { type: "board", leaderboard }                       points for the toss
 *   { type: "commentary", matchId, seq, commentary }     a line for an earlier ball
 *   { type: "error", code, message }                     sent before closing with code 44xx
 */
export function attachWebSocket(
  server,
  {
    hub = getHub(),
    heartbeatMs = 20_000,
    ringSize = 300,
    maxBuffered = 1_000_000,
    // Browsers send Origin on WebSocket upgrades and CORS does not apply, so a configured list is
    // checked here. Clients without Origin (scripts, the load test) are allowed: they are not
    // a cross-site risk.
    isOriginAllowed = null,
  } = {},
) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map();
  const send = (ws, data) => safeSend(ws, data, maxBuffered);

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== WS_PATH) return socket.destroy();
    const origin = req.headers.origin;
    if (origin && isOriginAllowed && !isOriginAllowed(origin)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return undefined;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      onConnection(ws, url.searchParams).catch((err) => {
        console.error('[ws] connection failed:', err);
        ws.close(1011, 'Internal error');
      });
    });
  });

  // Heartbeat: a client that did not answer the previous ping is gone.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, heartbeatMs);
  heartbeat.unref?.();

  async function onConnection(ws, params) {
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));
    ws.on('error', () => {}); // 'close' follows and cleans up

    const matchId = params.get('matchId');
    const token = params.get('token');
    const userId = token ? verifyToken(token) : null;
    if (token && !userId) return reject(ws, CLOSE_CODES.UNAUTHORIZED, 'Invalid token');
    if (!matchId) return reject(ws, CLOSE_CODES.BAD_REQUEST, 'matchId is required');

    const match = await Match.findById(matchId).lean();
    if (!match) return reject(ws, CLOSE_CODES.NOT_FOUND, 'Match not found');
    if (ws.readyState !== WebSocket.OPEN) return;

    // A since beyond the latest ball (e.g. from before a DB reset) would make every new
    // ball look like a duplicate, so clamp it to what exists.
    const since = Math.min(parseSince(params.get('since') ?? undefined), match.lastSeq);
    const client = { ws, userId, mode: 'buffering', pending: [], lastSent: since };

    // Join BEFORE reading history: every ball published from now on lands in `pending`,
    // every earlier one is already in the DB (ingest stores a ball before publishing it).
    const room = joinRoom(matchId);
    room.clients.add(client);
    ws.on('close', () => leaveRoom(room, client));
    // With the Redis hub the subscription is confirmed asynchronously: wait for it, or a ball
    // published in between would be neither in the history read below nor delivered live.
    await room.ready;

    send(
      ws,
      JSON.stringify({
        type: 'hello',
        matchId,
        since,
        match: matchSummary(match),
        serverTs: Date.now(),
      }),
    );
    await catchUp(room, client);
  }

  function reject(ws, code, message) {
    send(ws, JSON.stringify({ type: 'error', code, message }));
    ws.close(code, message);
  }

  function sendReplay(client, ball) {
    if (ball.seq <= client.lastSent) return;
    send(
      client.ws,
      JSON.stringify({ type: 'ball', seq: ball.seq, ball, replay: true, serverTs: Date.now() }),
    );
    client.lastSent = ball.seq;
  }

  /** Buffering -> live: history, then the pending live messages without dupes or gaps. */
  async function catchUp(room, client) {
    const fromBuffer = room.buffer.since(client.lastSent);
    const history = fromBuffer ?? (await allBallsSince(room.matchId, client.lastSent));
    for (const ball of history) sendReplay(client, ball);

    while (client.pending.length > 0) {
      const msg = client.pending.shift();
      if (msg.seq === null) {
        send(client.ws, msg.data);
        continue;
      }
      if (msg.seq <= client.lastSent) continue; // dedupe: already sent from history
      if (msg.seq > client.lastSent + 1) {
        // gap between history and live: fetch the missing balls
        const missing = await ballsBetween(room.matchId, client.lastSent, msg.seq);
        for (const ball of missing) sendReplay(client, ball);
      }
      send(client.ws, msg.data);
      client.lastSent = msg.seq;
    }

    // No await between the empty check and this line, so nothing can slip past.
    client.mode = 'live';
    send(
      client.ws,
      JSON.stringify({
        type: 'live',
        lastSeq: client.lastSent,
        source: fromBuffer ? 'buffer' : 'db',
      }),
    );
  }

  function joinRoom(matchId) {
    let room = rooms.get(matchId);
    if (room) return room;
    room = {
      matchId,
      clients: new Set(),
      buffer: createRingBuffer(ringSize),
      lastSeq: null,
      queue: Promise.resolve(),
    };
    // Hub messages are handled one at a time, in order, per room.
    room.unsubscribe = hub.subscribe(matchId, (json) => {
      room.queue = room.queue
        .then(() => onHubMessage(room, json))
        .catch((err) => console.error('[ws] hub message failed:', err));
    });
    room.ready = room.unsubscribe.ready ?? Promise.resolve();
    rooms.set(matchId, room);
    return room;
  }

  function leaveRoom(room, client) {
    room.clients.delete(client);
    if (room.clients.size === 0 && rooms.get(room.matchId) === room) {
      room.unsubscribe();
      rooms.delete(room.matchId);
    }
  }

  async function onHubMessage(room, json) {
    const msg = JSON.parse(json); // once per room, not per client
    if (msg.type === 'commentary') room.buffer.patch(msg.seq, { commentary: msg.commentary });
    if (msg.type !== 'ball') return deliver(room, null, json);

    const { seq } = msg.ball;
    if (room.lastSeq !== null && seq <= room.lastSeq) return; // duplicate publish
    if (room.lastSeq !== null && seq > room.lastSeq + 1) {
      // The hub skipped some balls: fill the gap from the DB for everyone at once.
      for (const ball of await ballsBetween(room.matchId, room.lastSeq, seq)) {
        const data = JSON.stringify({ type: 'ball', seq: ball.seq, ball, serverTs: Date.now() });
        deliver(room, ball.seq, data, ball);
      }
    }
    deliver(room, seq, json, msg.ball);
    room.lastSeq = seq;
  }

  /** Sends one pre-serialized message to every client in the room. */
  function deliver(room, seq, data, ball) {
    if (ball) room.buffer.push(ball);
    for (const client of room.clients) {
      if (client.mode === 'buffering') {
        client.pending.push({ seq, data });
      } else if (seq === null) {
        send(client.ws, data);
      } else if (seq <= client.lastSent) {
        continue; // it already got this one during catch-up
      } else if (seq > client.lastSent + 1) {
        // This client missed something: resync it through the buffering path.
        client.mode = 'buffering';
        client.pending.push({ seq, data });
        catchUp(room, client).catch(() => client.ws.terminate());
      } else {
        send(client.ws, data);
        client.lastSent = seq;
      }
    }
  }

  return {
    wss,
    rooms,
    async close() {
      clearInterval(heartbeat);
      for (const room of rooms.values()) room.unsubscribe();
      rooms.clear();
      for (const ws of wss.clients) ws.terminate();
      await new Promise((resolve) => wss.close(resolve));
    },
  };
}
