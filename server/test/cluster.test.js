// Two real server processes sharing one MongoDB and one Redis, like docker-compose.yml runs them.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { inject } from 'vitest';
import WebSocket from 'ws';
import { redisUrl, startRedis } from './helpers/redis.js';

const ENTRY = fileURLToPath(new URL('../src/index.js', import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort() {
  const srv = createServer().listen(0, '127.0.0.1');
  await once(srv, 'listening');
  const { port } = srv.address();
  await new Promise((r) => srv.close(r));
  return port;
}

/** Starts `node src/index.js` as instance `id`; resolves once it listens. */
async function startInstance(id, { port, mongoUri, prefix }) {
  const child = spawn(process.execPath, [ENTRY], {
    env: {
      ...process.env,
      PORT: String(port),
      MONGODB_URI: mongoUri,
      REDIS_URL: redisUrl(),
      REDIS_PREFIX: prefix,
      INSTANCE_ID: id,
      JWT_SECRET: 'cluster-test',
      BALL_INTERVAL_MS: '150',
      PACE_BY_CLIPS: 'false', // balls every 150 ms, not one per animation
      TOSS_MS: '0',
      OVER_BREAK_MS: '0', // no 5 s pause after each over in this timing test
      SIM_AUTOSTART: 'true',
      SIM_SEED: 'cluster',
      LEADER_TTL_MS: '1500',
      LEADER_RENEW_MS: '250',
      // Empty values beat the repo's .env (it never overrides): no LLM calls, no admin seed.
      GROQ_API_KEY: '',
      GEMINI_API_KEY: '',
      ADMIN_EMAIL: '',
      ADMIN_PASSWORD: '',
      KEEPALIVE_URL: '',
      CORS_ORIGINS: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const inst = { id, port, child, output: '', exited: false };
  child.stdout.on('data', (d) => (inst.output += d));
  child.stderr.on('data', (d) => (inst.output += d));
  child.on('exit', () => (inst.exited = true));

  const end = Date.now() + 20_000;
  while (!inst.output.includes('listening on')) {
    if (inst.exited || Date.now() > end) {
      throw new Error(`instance ${id} did not start:\n${inst.output}`);
    }
    await sleep(50);
  }
  return inst;
}

/** A feed client that records ball seqs (live and replayed) in arrival order. */
function watch(port) {
  const c = { seqs: [], hello: null, ws: null };
  c.ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=999999999`);
  c.ws.on('message', (data) => {
    const msg = JSON.parse(data);
    if (msg.type === 'hello') c.hello = msg;
    if (msg.type === 'ball') c.seqs.push(msg.ball.seq);
  });
  c.ws.on('error', () => {});
  return c;
}

const contiguous = (seqs) => seqs.every((s, i) => i === 0 || s === seqs[i - 1] + 1);
const leads = (inst) => inst.output.includes(`[leader] ${inst.id} leads`);

describe.skipIf(!redisUrl())('two server instances on one Redis', () => {
  let redis;
  let A;
  let B;
  const clients = [];

  beforeAll(async () => {
    redis = await startRedis();
    const mongo = new URL(inject('mongoUri'));
    mongo.pathname = `/cluster-${randomUUID()}`;
    const shared = { mongoUri: mongo.toString(), prefix: redis.prefix };
    // Start one after the other so the first is the leader (the assertions below don't need it).
    A = await startInstance('A', { ...shared, port: await freePort() });
    B = await startInstance('B', { ...shared, port: await freePort() });
  }, 60_000);

  afterAll(async () => {
    for (const c of clients) c.ws.terminate();
    for (const inst of [A, B]) if (inst && !inst.exited) inst.child.kill();
    await redis?.cleanup();
  });

  it('a client on each instance gets every ball exactly once, and one instance generates', async () => {
    const onA = watch(A.port);
    const onB = watch(B.port);
    clients.push(onA, onB);
    await sleep(3000);

    // Same balls, in order, no gaps, no duplicates, on both instances.
    const common = Math.min(onA.seqs.at(-1), onB.seqs.at(-1));
    const first = Math.max(onA.seqs[0], onB.seqs[0]);
    const window = (seqs) => seqs.filter((s) => s >= first && s <= common);
    expect(onA.seqs.length).toBeGreaterThanOrEqual(8);
    expect(contiguous(onA.seqs)).toBe(true);
    expect(contiguous(onB.seqs)).toBe(true);
    expect(new Set(onA.seqs).size).toBe(onA.seqs.length);
    expect(new Set(onB.seqs).size).toBe(onB.seqs.length);
    expect(window(onB.seqs)).toEqual(window(onA.seqs));

    // Exactly one leader, and it is the one holding the lock.
    expect([leads(A), leads(B)].filter(Boolean)).toHaveLength(1);
    const leader = leads(A) ? A : B;
    expect(await redis.client.get(`${redis.prefix}sim:lock:demo`)).toBe(leader.id);

    // One generator: about one ball per 150 ms, not two (3 s -> ~20; two leaders -> ~40).
    expect(onA.seqs.length).toBeLessThan(32);
  }, 20_000);

  it('the other instance takes over when the leader dies, with no ball lost or repeated', async () => {
    const leader = leads(A) ? A : B;
    const follower = leader === A ? B : A;
    const onFollower = clients[leader === A ? 1 : 0];
    const before = onFollower.seqs.length;

    leader.child.kill('SIGKILL'); // no clean shutdown: the lease has to expire (1.5 s)
    await sleep(4000);

    expect(leads(follower)).toBe(true);
    expect(await redis.client.get(`${redis.prefix}sim:lock:demo`)).toBe(follower.id);
    expect(onFollower.seqs.length).toBeGreaterThan(before + 5); // balls kept coming
    expect(contiguous(onFollower.seqs)).toBe(true);
    expect(new Set(onFollower.seqs).size).toBe(onFollower.seqs.length);
  }, 20_000);
});
