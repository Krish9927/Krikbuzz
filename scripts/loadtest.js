#!/usr/bin/env node
// Load test for the live feed: N WebSocket clients on one match for a fixed time.
//
//   node scripts/loadtest.js --url wss://krikbuzz-api.onrender.com/ws
//        [--match demo] [--clients 50] [--duration 120]
//        [--drop 10] [--drop-at 30] [--drop-for 20] [--grace 10] [--json]
//
// 1. A probe connection reads the match's lastSeq (S) from the hello message.
// 2. Every client connects with since=S, so each must receive exactly S+1 .. the last seq.
// 3. Per-ball delivery latency = receive time - serverTs, for live (not replayed) balls.
// 4. Reconnect test: at --drop-at seconds, --drop clients are cut off (socket terminated, like a
//    lost network) for --drop-for seconds, then reconnect with since=<last seq they had>. They
//    must get the missed balls as a replay, with no gaps or duplicates.
// 5. At --duration the highest seq seen becomes the cutoff; clients get --grace seconds to
//    receive everything up to it. Every client must then hold every seq from S+1 to the cutoff.
//
// Exit code 0 when every check passes, 1 otherwise.
//
// Latency uses the server's clock (serverTs) and this machine's clock. Against a remote server
// the numbers include the offset between the two clocks: sync your clock (NTP) and read p50 as
// "about", or compare runs rather than trusting absolute values.
import WebSocket from 'ws';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

export function percentile(sorted, p) {
  if (sorted.length === 0) return NaN;
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, i)];
}

/**
 * Checks each client's received seqs against startSeq+1 .. cutoff.
 * clients: [{ id, seqs: number[] (in arrival order), dropped?: boolean, replayed?: number }]
 * Returns { ok, expected, complete, problems: string[] }.
 */
export function analyse(clients, { startSeq, cutoff }) {
  const expected = Math.max(0, cutoff - startSeq);
  const problems = [];
  if (expected === 0)
    problems.push('No balls were bowled during the test: is the simulator running?');

  let complete = 0;
  for (const c of clients) {
    const inRange = c.seqs.filter((s) => s > startSeq && s <= cutoff);
    const unique = new Set(inRange);
    const dupes = inRange.length - unique.size;
    const missing = [];
    for (let s = startSeq + 1; s <= cutoff; s++) if (!unique.has(s)) missing.push(s);
    const outOfOrder = inRange.some((s, i) => i > 0 && s < inRange[i - 1]);

    if (missing.length) {
      const shown = missing.slice(0, 10).join(', ') + (missing.length > 10 ? ', ...' : '');
      problems.push(`client ${c.id}: missing ${missing.length} ball(s): ${shown}`);
    }
    if (dupes) problems.push(`client ${c.id}: ${dupes} duplicate ball(s)`);
    if (outOfOrder) problems.push(`client ${c.id}: balls arrived out of order`);
    if (!missing.length && !dupes && !outOfOrder) complete += 1;
  }
  return { ok: problems.length === 0, expected, complete, problems };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const withQuery = (url, query) =>
  `${url}${url.includes('?') ? '&' : '?'}${new URLSearchParams(query)}`;

/** Opens one connection and resolves with its hello message. */
function probe(url, matchId, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(withQuery(url, { matchId, since: '999999999999' }));
    const timer = setTimeout(() => {
      ws.terminate();
      reject(new Error(`No hello from ${url} within ${timeoutMs / 1000} s`));
    }, timeoutMs);
    ws.on('message', (data) => {
      const msg = JSON.parse(data);
      if (msg.type === 'hello') {
        clearTimeout(timer);
        ws.close();
        resolve(msg);
      } else if (msg.type === 'error') {
        clearTimeout(timer);
        ws.close();
        reject(new Error(`${msg.code}: ${msg.message}`));
      }
    });
    ws.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

/** A load-test client: tracks seqs, latencies and replays across reconnects. */
function createClient(id, { url, matchId, since, onError }) {
  const c = {
    id,
    seqs: [],
    latencies: [],
    replayed: 0,
    lastSeq: since,
    dropped: false,
    connects: 0,
    unexpectedCloses: 0,
    ws: null,
    cutoff: Infinity,
  };

  c.connect = () => {
    c.connects += 1;
    const ws = new WebSocket(withQuery(url, { matchId, since: String(c.lastSeq) }));
    c.ws = ws;
    ws.on('message', (data) => {
      const msg = JSON.parse(data);
      if (msg.type === 'error') onError(`client ${id}: ${msg.code} ${msg.message}`);
      if (msg.type !== 'ball') return;
      const { seq } = msg.ball;
      if (seq > c.cutoff) return;
      c.seqs.push(seq);
      if (seq > c.lastSeq) c.lastSeq = seq;
      if (msg.replay) c.replayed += 1;
      else if (typeof msg.serverTs === 'number') c.latencies.push(Date.now() - msg.serverTs);
    });
    ws.on('error', (err) => onError(`client ${id}: ${err.message}`));
    ws.on('close', (code) => {
      if (c.closing || c.dropping || c.ws !== ws) return;
      // The server (or the network) closed it: count it, and reconnect with since like the real
      // client does, so the seq check still shows whether anything was lost.
      c.unexpectedCloses += 1;
      onError(`client ${id}: closed unexpectedly (${code}), reconnecting with since=${c.lastSeq}`);
      setTimeout(() => {
        if (!c.closing && c.ws === ws) c.connect();
      }, 1000);
    });
  };

  /** Simulates a lost connection: no close handshake, like a dead network. */
  c.drop = () => {
    c.dropping = true;
    c.dropped = true;
    c.replayed = 0;
    c.ws.terminate();
  };
  c.reconnect = () => {
    c.dropping = false;
    c.connect();
  };
  c.close = () => {
    c.closing = true;
    c.ws?.terminate();
  };
  return c;
}

/**
 * Runs the load test and returns a report. Times are in seconds.
 * log: { log, error } (console by default).
 */
export async function runLoadTest({
  url,
  matchId = 'demo',
  clients: clientCount = 50,
  duration = 120,
  drop = 10,
  dropAt = 30,
  dropFor = 20,
  grace = 10,
  log = console,
}) {
  const errors = [];
  const onError = (e) => {
    if (errors.length < 50) errors.push(e);
  };

  const hello = await probe(url, matchId);
  const startSeq = hello.match?.lastSeq ?? 0;
  log.log(
    `Match ${matchId} at seq ${startSeq}. Connecting ${clientCount} clients to ${url} for ${duration} s...`,
  );

  const clients = Array.from({ length: clientCount }, (_, i) =>
    createClient(i + 1, { url, matchId, since: startSeq, onError }),
  );
  for (const c of clients) c.connect();

  const started = Date.now();
  const highest = () => Math.max(startSeq, ...clients.map((c) => c.lastSeq));
  const reconnect = { clients: 0, missedWhileAway: 0, replayed: [] };
  const dropCount = Math.min(drop, clientCount);
  const doDrop = dropCount > 0 && dropAt + dropFor < duration;
  if (dropCount > 0 && !doDrop)
    log.log('Skipping the reconnect test: drop-at + drop-for must be < duration.');

  if (doDrop) {
    await sleep(dropAt * 1000);
    const victims = clients.slice(0, dropCount);
    const seqAtDrop = highest();
    log.log(`Dropping ${dropCount} clients at seq ${seqAtDrop} for ${dropFor} s...`);
    for (const c of victims) c.drop();
    await sleep(dropFor * 1000);
    const seqAtReconnect = highest();
    log.log(`Reconnecting them with since=<their last seq> (feed is at seq ${seqAtReconnect})...`);
    for (const c of victims) c.reconnect();
    reconnect.clients = dropCount;
    reconnect.missedWhileAway = seqAtReconnect - seqAtDrop;
  }

  await sleep(Math.max(0, duration * 1000 - (Date.now() - started)));
  const cutoff = highest();
  for (const c of clients) c.cutoff = cutoff;
  log.log(`Time is up at seq ${cutoff}. Waiting up to ${grace} s for in-flight balls...`);
  const graceEnd = Date.now() + grace * 1000;
  while (Date.now() < graceEnd && clients.some((c) => c.lastSeq < cutoff)) await sleep(200);
  for (const c of clients) c.close();

  const result = analyse(clients, { startSeq, cutoff });
  const latencies = clients.flatMap((c) => c.latencies).sort((a, b) => a - b);
  reconnect.replayed = clients.filter((c) => c.dropped).map((c) => c.replayed);
  const unexpectedCloses = clients.reduce((n, c) => n + c.unexpectedCloses, 0);
  if (unexpectedCloses > 0) {
    result.problems.push(
      `${unexpectedCloses} connection(s) were closed by the server or network during the test.`,
    );
    result.ok = false;
  }
  if (doDrop && reconnect.missedWhileAway > 0 && reconnect.replayed.some((n) => n === 0)) {
    result.problems.push('A reconnected client got no replayed balls although balls were missed.');
    result.ok = false;
  }

  return {
    ok: result.ok,
    url,
    matchId,
    clients: clientCount,
    durationSec: duration,
    startSeq,
    cutoff,
    ballsExpectedPerClient: result.expected,
    clientsComplete: result.complete,
    latencyMs: {
      samples: latencies.length,
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      max: latencies.at(-1) ?? NaN,
    },
    reconnect,
    unexpectedCloses,
    problems: result.problems,
    errors,
  };
}

function printReport(r, log = console) {
  log.log('');
  log.log(`Clients:            ${r.clients} for ${r.durationSec} s on ${r.url}`);
  log.log(`Balls (per client): ${r.ballsExpectedPerClient} (seq ${r.startSeq + 1}..${r.cutoff})`);
  log.log(
    `Complete clients:   ${r.clientsComplete}/${r.clients} (every seq, no gaps, no duplicates)`,
  );
  log.log(
    `Latency (live):     p50 ${r.latencyMs.p50} ms, p95 ${r.latencyMs.p95} ms, max ${r.latencyMs.max} ms (${r.latencyMs.samples} samples)`,
  );
  if (r.reconnect.clients) {
    log.log(
      `Reconnect:          ${r.reconnect.clients} clients dropped, ${r.reconnect.missedWhileAway} balls bowled while away, replayed per client: ${r.reconnect.replayed.join(', ')}`,
    );
  }
  log.log(`Unexpected closes:  ${r.unexpectedCloses}`);
  for (const e of r.errors.slice(0, 10)) log.log(`  note: ${e}`);
  if (r.errors.length > 10) log.log(`  note: ... and ${r.errors.length - 10} more`);
  for (const p of r.problems) log.log(`  FAIL: ${p}`);
  log.log(r.ok ? '\nPASS' : '\nFAIL');
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const { values: o } = parseArgs({
    options: {
      url: { type: 'string', default: 'ws://localhost:4000/ws' },
      match: { type: 'string', default: 'demo' },
      clients: { type: 'string', default: '50' },
      duration: { type: 'string', default: '120' },
      drop: { type: 'string', default: '10' },
      'drop-at': { type: 'string', default: '30' },
      'drop-for': { type: 'string', default: '20' },
      grace: { type: 'string', default: '10' },
      json: { type: 'boolean', default: false },
    },
  });
  try {
    const report = await runLoadTest({
      url: o.url,
      matchId: o.match,
      clients: Number(o.clients),
      duration: Number(o.duration),
      drop: Number(o.drop),
      dropAt: Number(o['drop-at']),
      dropFor: Number(o['drop-for']),
      grace: Number(o.grace),
      log: o.json ? { log: () => {}, error: console.error } : console,
    });
    if (o.json) console.log(JSON.stringify(report, null, 2));
    else printReport(report);
    process.exit(report.ok ? 0 : 1);
  } catch (err) {
    console.error(`Load test could not run: ${err.message}`);
    process.exit(1);
  }
}
