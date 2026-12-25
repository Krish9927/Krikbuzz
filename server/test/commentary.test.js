import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { startWsServer, connect, isLive } from './helpers/ws.js';
import {
  buildCommentaryPrompt,
  cleanCommentary,
  templateCommentary,
  generateCommentary,
  createCommentaryQueue,
  aiCommentary,
  setCommentaryQueue,
  PROMPT_FIELDS,
  COMMENTARY_SYSTEM_PROMPT,
  MAX_WORDS,
} from '../src/ai/commentary.js';
import { setLlm, createFakeLlm } from '../src/ai/llm.js';
import { ensureMatch } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { Ball } from '../src/models/Ball.js';
import { User } from '../src/models/User.js';
import { signToken } from '../src/lib/auth.js';
import { createApp } from '../src/app.js';
import { commentaryLimiter } from '../src/routes/matches.js';
import { getHub } from '../src/realtime/hub.js';
import { applyBall, createInnings } from '../src/lib/scoring.js';

/** A real ball shape, as ingest stores it. */
function ballFor(outcome, seq = 7) {
  const { ball } = applyBall(createInnings(), outcome);
  return { ...ball, matchId: 'secret-match', seq, cycle: 3, innings: 1, createdAt: new Date() };
}

const words = (s) => s.split(/\s+/).filter(Boolean).length;
const llmReturning = (fn) => ({ complete: vi.fn(fn), classifyAbuse: async () => ({}) });
/** An LLM that answers only after `ms` (unref'd so it never keeps the test run alive). */
const slowLlm = (ms, text = 'late line') =>
  llmReturning(() => new Promise((r) => setTimeout(() => r(text), ms).unref()));

describe('prompt', () => {
  it('contains ONLY the whitelisted fields of that one ball', () => {
    const ball = { ...ballFor({ runs: 4 }), extraSecret: 'x', commentary: { text: 'old' } };
    const { system, prompt } = buildCommentaryPrompt(ball);

    expect(system).toBe(COMMENTARY_SYSTEM_PROMPT);
    const facts = JSON.parse(prompt);
    // `dismissal` is sent for wickets only.
    expect(Object.keys(facts).sort()).toEqual(
      PROMPT_FIELDS.filter((f) => f !== 'dismissal').sort(),
    );
    expect(facts).toEqual({
      label: '0.1',
      innings: 1,
      isLegal: true,
      extra: null,
      runs: 4,
      batterRuns: 4,
      extrasRuns: 0,
      wicket: false,
      scoreAfter: { runs: 4, wickets: 0, overs: '0.1' },
    });
    // No match, seq, cycle, timestamps, earlier commentary or anything else.
    for (const leaked of ['secret-match', 'extraSecret', 'cycle', 'seq', 'createdAt', 'old']) {
      expect(prompt).not.toContain(leaked);
    }
  });

  it('is what the LLM actually receives, and nothing about the match or chat', async () => {
    const llm = llmReturning(async () => 'Cracking shot for four.');
    await generateCommentary(ballFor({ runs: 4 }), { llm });

    expect(llm.complete).toHaveBeenCalledTimes(1);
    const { system, prompt } = llm.complete.mock.calls[0][0];
    expect(system).toBe(COMMENTARY_SYSTEM_PROMPT);
    expect(Object.keys(JSON.parse(prompt)).every((k) => PROMPT_FIELDS.includes(k))).toBe(true);
  });
});

describe('cleanCommentary', () => {
  it('keeps the first non-empty line, strips quotes and caps at 20 words', () => {
    expect(cleanCommentary('\n  "What a shot!"  \nsecond line')).toBe('What a shot!');
    const long = Array.from({ length: 30 }, (_, i) => `w${i}`).join(' ');
    expect(words(cleanCommentary(long))).toBe(MAX_WORDS);
  });

  it('returns null for empty output', () => {
    expect(cleanCommentary('  \n ')).toBeNull();
    expect(cleanCommentary(undefined)).toBeNull();
  });
});

describe('templateCommentary', () => {
  it.each([
    [{ runs: 0 }, '0.1: Dot ball, well bowled. Score 0/0.'],
    [{ runs: 1 }, '0.1: 1 run taken. Score 1/0.'],
    [{ runs: 2 }, '0.1: 2 runs taken. Score 2/0.'],
    [{ runs: 4 }, '0.1: FOUR! Raced away to the boundary. Score 4/0.'],
    [{ runs: 6 }, '0.1: SIX! That sails over the rope. Score 6/0.'],
    [{ wicket: true }, '0.1: WICKET! The batter has to go. Score 0/1.'],
    [{ extra: 'wide' }, '0.0: Wide, 1 added to the total. Score 1/0.'],
    [{ extra: 'noball', runs: 2 }, '0.0: No-ball! 3 to the total and a free hit. Score 3/0.'],
    [{ extra: 'bye', runs: 1 }, '0.1: Bye, 1 run taken. Score 1/0.'],
    [{ extra: 'legbye', runs: 2 }, '0.1: Leg bye, 2 runs taken. Score 2/0.'],
  ])('%j -> %s', (outcome, expected) => {
    const text = templateCommentary(ballFor(outcome));
    expect(text).toBe(expected);
    expect(words(text)).toBeLessThanOrEqual(MAX_WORDS);
  });

  it('is deterministic', () => {
    const ball = ballFor({ runs: 6 });
    expect(templateCommentary(ball)).toBe(templateCommentary(ball));
  });
});

describe('generateCommentary', () => {
  it('uses the LLM line when it answers in time', async () => {
    const llm = llmReturning(async () => 'Edged and it races away for four!');
    expect(await generateCommentary(ballFor({ runs: 4 }), { llm })).toEqual({
      text: 'Edged and it races away for four!',
      source: 'llm',
    });
  });

  it('falls back to the template when the LLM is slower than the timeout', async () => {
    const ball = ballFor({ runs: 6 });
    const started = Date.now();
    const result = await generateCommentary(ball, { llm: slowLlm(10_000), timeoutMs: 100 });
    expect(result).toEqual({ text: templateCommentary(ball), source: 'template' });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it.each([
    ['throws', () => Promise.reject(new Error('down'))],
    [
      'throws synchronously',
      () => {
        throw new Error('boom');
      },
    ],
    ['returns nothing', async () => '   '],
  ])('falls back to the template when the LLM %s', async (_name, fn) => {
    const ball = ballFor({ wicket: true });
    expect(await generateCommentary(ball, { llm: llmReturning(fn) })).toEqual({
      text: templateCommentary(ball),
      source: 'template',
    });
  });
});

describe('commentary queue', () => {
  beforeAll(startDb);
  afterAll(stopDb);
  beforeEach(async () => {
    await clearDb();
    await ensureMatch({ id: 'q', title: 'Q', teams: ['A', 'B'] });
  });
  afterEach(() => {
    setLlm(createFakeLlm());
    setCommentaryQueue(null);
  });

  it('stores the line on the ball and publishes a commentary event', async () => {
    setLlm(llmReturning(async () => 'Smashed for six!'));
    const queue = createCommentaryQueue();
    setCommentaryQueue(queue);
    const events = [];
    const off = getHub().subscribe('q', (j) => events.push(JSON.parse(j)));

    await ingestBall('q', { runs: 6 });
    await queue.idle();
    off();

    const stored = await Ball.findOne({ matchId: 'q', seq: 1 }).lean();
    expect(stored.commentary).toEqual({ text: 'Smashed for six!', source: 'llm' });
    const types = events.map((e) => e.type);
    expect(types.indexOf('ball')).toBeLessThan(types.indexOf('commentary'));
    expect(events.find((e) => e.type === 'commentary')).toMatchObject({
      matchId: 'q',
      seq: 1,
      commentary: { text: 'Smashed for six!', source: 'llm' },
      serverTs: expect.any(Number),
    });
  });

  it('spends no LLM call on its own when commentary is on request', async () => {
    const llm = llmReturning(async () => 'line');
    setLlm(llm);
    setCommentaryQueue(createCommentaryQueue({ automatic: false }));
    await ingestBall('q', { runs: 4 });
    const line = async () => (await Ball.findOne({ matchId: 'q' }).lean()).commentary?.source;
    await expect.poll(line).toBe('template');
    expect(llm.complete).not.toHaveBeenCalled();
  });

  it('runs at most 2 LLM calls at once and drops the oldest waiting balls beyond 20', async () => {
    let active = 0;
    let maxActive = 0;
    const seen = [];
    setLlm(
      llmReturning(async ({ prompt }) => {
        seen.push(JSON.parse(prompt).label);
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 20));
        active--;
        return 'line';
      }),
    );
    // Store 30 balls first (no queue installed), then let them all hit the queue at once.
    for (let i = 0; i < 30; i++) await ingestBall('q', { runs: 1 });
    const stored = await Ball.find({ matchId: 'q' }).sort({ seq: 1 }).lean();
    const queue = createCommentaryQueue({ concurrency: 2, maxPending: 20, timeoutMs: 1000 });
    for (const ball of stored) queue.enqueue('q', ball);
    await queue.idle();

    // Seqs 1 and 2 start at once, 3..30 wait; beyond 20 waiting, the oldest (3..10) are dropped.
    expect(maxActive).toBe(2);
    expect(seen).toHaveLength(22);
    const balls = await Ball.find({ matchId: 'q' }).sort({ seq: 1 }).lean();
    expect(balls.every((b) => b.commentary)).toBe(true); // every ball still gets a line
    const bySource = (source) =>
      balls.filter((b) => b.commentary.source === source).map((b) => b.seq);
    expect(bySource('template')).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    expect(bySource('llm')).toEqual([1, 2, ...Array.from({ length: 20 }, (_, i) => 11 + i)]);
  });

  it('enqueue never waits, even when the queue is full of slow LLM calls', () => {
    setLlm(slowLlm(10_000));
    const queue = createCommentaryQueue({ timeoutMs: 50 });
    const started = performance.now();
    for (let seq = 1; seq <= 100; seq++) queue.enqueue('q', ballFor({ runs: 1 }, seq));
    expect(performance.now() - started).toBeLessThan(50);
    expect(queue.stats).toEqual({ running: 2, pending: 20 });
    return queue.idle();
  });
});

describe('AI commentary on request', () => {
  const app = createApp();
  let token;
  const ask = (seq, auth = token) => {
    const req = request(app).post(`/api/matches/q/balls/${seq}/commentary`);
    return auth ? req.set('Authorization', `Bearer ${auth}`) : req;
  };
  const template = { text: '0.1: SIX! That sails over the rope. Score 6/0.', source: 'template' };

  beforeAll(startDb);
  afterAll(stopDb);
  beforeEach(async () => {
    await clearDb();
    commentaryLimiter.reset();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await ensureMatch({ id: 'q', title: 'Q', teams: ['A', 'B'] });
    await ingestBall('q', { runs: 6 });
    token = signToken(await User.create({ email: 'c@x.io', passwordHash: 'x', name: 'C' }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    setLlm(createFakeLlm());
  });

  it('writes, stores and sends the line once, however many fans click', async () => {
    const llm = llmReturning(async () => 'Launched into the stands!');
    setLlm(llm);
    const events = [];
    const off = getHub().subscribe('q', (j) => events.push(JSON.parse(j)));
    const commentary = { text: 'Launched into the stands!', source: 'llm' };

    const ball = await Ball.findOne({ matchId: 'q', seq: 1 }).lean();
    const both = await Promise.all([aiCommentary(ball), aiCommentary(ball)]);
    expect(both).toEqual([
      { commentary, problem: null },
      { commentary, problem: null },
    ]);
    const res = await ask(1);
    off();

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ commentary, problem: null });
    expect(llm.complete).toHaveBeenCalledTimes(1);
    expect(events).toMatchObject([{ type: 'commentary', matchId: 'q', seq: 1, commentary }]);
  });

  it.each([
    ['limit', Object.assign(new Error('groq HTTP 429'), { limited: true })],
    ['unavailable', new Error('groq HTTP 500')],
  ])('answers with the predefined line and problem "%s"', async (problem, err) => {
    setLlm(llmReturning(() => Promise.reject(err)));
    const res = await ask(1);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ commentary: template, problem });

    // A failure is not remembered: a later click tries again.
    setLlm(llmReturning(async () => 'Huge!'));
    expect((await ask(1)).body.commentary).toEqual({ text: 'Huge!', source: 'llm' });
  });

  it('gives up on a slow LLM', async () => {
    const ball = await Ball.findOne({ matchId: 'q', seq: 1 }).lean();
    const result = await aiCommentary(ball, { llm: slowLlm(10_000), timeoutMs: 50 });
    expect(result).toEqual({ commentary: template, problem: 'unavailable' });
  });

  it('needs a login and an existing ball, and is rate limited', async () => {
    expect((await ask(1, null)).status).toBe(401);
    expect((await ask('abc')).status).toBe(400);
    expect((await ask(99)).status).toBe(404);
    for (let i = 0; i < 10; i++) expect((await ask(1)).status).toBe(200);
    const res = await ask(1);
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('never blocks the feed', () => {
  let srv;
  beforeAll(async () => {
    await startDb();
    srv = await startWsServer({ heartbeatMs: 60_000 });
  });
  afterAll(async () => {
    await srv.close();
    await stopDb();
  });
  afterEach(() => {
    setLlm(createFakeLlm());
    setCommentaryQueue(null);
  });

  it('ball events go out on time while the LLM hangs for 10 s; commentary follows as templates', async () => {
    await clearDb();
    await ensureMatch({ id: 'live', title: 'Live', teams: ['A', 'B'] });
    setLlm(slowLlm(10_000)); // every LLM call hangs for 10 s
    const queue = createCommentaryQueue(); // real settings: concurrency 2, 20 pending, 2.5 s
    setCommentaryQueue(queue);

    const watcher = connect(srv.url, { matchId: 'live', since: 0 });
    try {
      await watcher.waitFor(isLive);

      // Bowl 6 balls, 100 ms apart, timing each ingest and each WS delivery.
      const sentAt = {};
      for (let i = 0; i < 6; i++) {
        const t0 = Date.now();
        const { ball } = await ingestBall('live', { runs: i % 2 ? 4 : 1 });
        sentAt[ball.seq] = t0;
        expect(Date.now() - t0).toBeLessThan(500); // ingest itself is not slowed down
        await new Promise((r) => setTimeout(r, 100));
      }
      await watcher.waitFor(
        (m) => m.filter((x) => x.type === 'ball').length === 6,
        2000,
        '6 balls',
      );

      // Every ball reached the client within 500 ms of being bowled, long before any
      // commentary could exist (the first template is due at 2.5 s).
      const arrivals = watcher.messages.filter((x) => x.type === 'ball');
      for (const m of arrivals) expect(m.serverTs - sentAt[m.ball.seq]).toBeLessThan(500);
      expect(watcher.messages.some((x) => x.type === 'commentary')).toBe(false);

      // Commentary arrives later, from the template, for every ball.
      await watcher.waitFor(
        (m) => m.filter((x) => x.type === 'commentary').length === 6,
        12_000,
        '6 commentary events',
      );
      const lines = watcher.messages.filter((x) => x.type === 'commentary');
      expect(lines.every((c) => c.commentary.source === 'template')).toBe(true);
      const firstBall = watcher.messages.findIndex((x) => x.type === 'ball');
      const lastBall = watcher.messages.findLastIndex((x) => x.type === 'ball');
      const firstLine = watcher.messages.findIndex((x) => x.type === 'commentary');
      expect(firstLine).toBeGreaterThan(lastBall);
      expect(firstBall).toBeGreaterThan(-1);
    } finally {
      watcher.close();
    }
    await queue.idle();
  }, 20_000);
});
