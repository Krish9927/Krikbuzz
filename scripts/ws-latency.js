#!/usr/bin/env node
// Measures live ball delivery latency over the WebSocket feed using each message's serverTs.
//
//   node scripts/ws-latency.js [--url ws://localhost:4000/ws] [--match demo]
//                              [--clients 1] [--balls 30] [--timeout 120]
//
// Latency = receive time - serverTs. Replayed (catch-up) balls are ignored. Run it on the same
// machine as the server, or with synced clocks, or the numbers are meaningless.
import WebSocket from 'ws';
import { parseArgs } from 'node:util';

const { values: opts } = parseArgs({
  options: {
    url: { type: 'string', default: 'ws://localhost:4000/ws' },
    match: { type: 'string', default: 'demo' },
    clients: { type: 'string', default: '1' },
    balls: { type: 'string', default: '30' },
    timeout: { type: 'string', default: '120' },
  },
});
const clientCount = Number(opts.clients);
const ballsPerClient = Number(opts.balls);

export function percentile(sorted, p) {
  if (sorted.length === 0) return NaN;
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, i)];
}

function runClient(id) {
  return new Promise((resolve) => {
    const latencies = [];
    const ws = new WebSocket(
      `${opts.url}?matchId=${encodeURIComponent(opts.match)}&since=999999999`,
    );
    ws.on('message', (data) => {
      const msg = JSON.parse(data);
      if (msg.type === 'error') console.error(`client ${id}: ${msg.message}`);
      if (msg.type !== 'ball' || msg.replay) return;
      latencies.push(Date.now() - msg.serverTs);
      if (latencies.length >= ballsPerClient) ws.close();
    });
    ws.on('error', (err) => console.error(`client ${id}: ${err.message}`));
    ws.on('close', () => resolve(latencies));
  });
}

console.log(
  `Measuring ${ballsPerClient} live balls on ${clientCount} client(s) at ${opts.url} (match ${opts.match})...`,
);
const timer = setTimeout(
  () => {
    console.error(`Timed out after ${opts.timeout}s`);
    process.exit(1);
  },
  Number(opts.timeout) * 1000,
);

const all = (await Promise.all(Array.from({ length: clientCount }, (_, i) => runClient(i))))
  .flat()
  .sort((a, b) => a - b);
clearTimeout(timer);

if (all.length === 0) {
  console.error('No live balls received. Is the server running and the simulator started?');
  process.exit(1);
}
console.log(`samples: ${all.length}`);
console.log(`p50: ${percentile(all, 50)} ms`);
console.log(`p95: ${percentile(all, 95)} ms`);
console.log(`max: ${all.at(-1)} ms`);
