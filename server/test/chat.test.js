import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { startWsServer, connect, isLive } from './helpers/ws.js';
import { createApp } from '../src/app.js';
import { ensureMatch, startNewCycle } from '../src/lib/matches.js';
import { chatLimiter } from '../src/lib/chat.js';
import { setLlm, createFakeLlm } from '../src/ai/llm.js';
import { Chat } from '../src/models/Chat.js';
import { User } from '../src/models/User.js';
import { signToken } from '../src/lib/auth.js';
import { getHub } from '../src/realtime/hub.js';

const app = createApp();
const M = 'm';

async function makeUser(name) {
  const user = await User.create({ name, email: `${name.toLowerCase()}@x.com`, passwordHash: 'x' });
  return { user, token: signToken(user) };
}

const send = (token, text, matchId = M) => {
  const req = request(app).post(`/api/matches/${matchId}/chat`).send({ text });
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};

/** Collects chat events published on the hub. */
function watchChat(matchId = M) {
  const events = [];
  const off = getHub().subscribe(matchId, (json) => {
    const msg = JSON.parse(json);
    if (msg.type === 'chat') events.push(msg);
  });
  return { events, off };
}

let fan;
let now;

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  chatLimiter.reset();
  now = 1_000_000;
  chatLimiter.setClock(() => now);
  await ensureMatch({ id: M, title: 'M', teams: ['A', 'B'] });
  fan = await makeUser('Fan');
});
afterEach(() => {
  chatLimiter.reset();
  setLlm(createFakeLlm());
  delete process.env.LLM_MODERATION_TIMEOUT_MS;
});

describe('POST /api/matches/:id/chat', () => {
  it('201: stores the message and broadcasts a chat event', async () => {
    const { events, off } = watchChat();
    const res = await send(fan.token, '  What a shot!  ');
    off();

    expect(res.status).toBe(201);
    expect(res.body.message).toEqual({
      id: expect.any(String),
      matchId: M,
      userId: fan.user._id.toString(),
      name: 'Fan',
      badge: null,
      text: 'What a shot!',
      createdAt: expect.any(String),
    });
    expect(await Chat.countDocuments()).toBe(1);
    expect(events).toHaveLength(1);
    expect(events[0].message).toEqual(res.body.message);
  });

  it("stores the match's current cycle, so retention can delete old cycles' chat", async () => {
    await send(fan.token, 'first match');
    await startNewCycle(M);
    await send(fan.token, 'second match');
    const stored = await Chat.find().sort({ createdAt: 1 }).lean();
    expect(stored.map((c) => [c.text, c.cycle])).toEqual([
      ['first match', 1],
      ['second match', 2],
    ]);
  });

  it('401 without a token, 404 for an unknown match', async () => {
    await send(null, 'hi').expect(401);
    await send(fan.token, 'hi', 'nope').expect(404);
  });

  it.each([
    ['empty text', ''],
    ['only spaces', '    '],
    ['281 characters', 'a'.repeat(281)],
    ['not a string', 42],
  ])('400 for %s', async (_name, text) => {
    const res = await send(fan.token, text);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('accepts exactly 280 characters, counting an emoji as one', async () => {
    await send(fan.token, 'a'.repeat(280)).expect(201);
    await send(fan.token, '🏏'.repeat(280)).expect(201); // 560 UTF-16 units
  });
});

describe('rate limit (5 per 10 s per user per match)', () => {
  it('allows 5, then the 6th is 429 with Retry-After', async () => {
    for (let i = 0; i < 5; i++) {
      now += 100;
      await send(fan.token, `msg ${i}`).expect(201);
    }
    now += 100;
    const res = await send(fan.token, 'one too many');

    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
    // Oldest hit was 500 ms ago, so it leaves the window in 9.5 s -> Retry-After: 10
    expect(res.headers['retry-after']).toBe('10');
    expect(await Chat.countDocuments()).toBe(5);
  });

  it('the window slides: a slot frees up exactly when the oldest message is 10 s old', async () => {
    for (let i = 0; i < 5; i++) {
      await send(fan.token, `msg ${i}`).expect(201);
      now += 1000; // messages at t = 0, 1, 2, 3, 4 s
    }
    now = 1_000_000 + 9_900;
    const blocked = await send(fan.token, 'too soon');
    expect(blocked.status).toBe(429);
    expect(blocked.headers['retry-after']).toBe('1'); // 100 ms left, rounded up

    now = 1_000_000 + 10_000; // the t=0 message leaves the window
    await send(fan.token, 'now ok').expect(201);

    now = 1_000_000 + 10_500; // still 5 in the window (1, 2, 3, 4, 10 s)
    await send(fan.token, 'blocked again').expect(429);

    now = 1_000_000 + 30_000; // everything expired: a full window again
    for (let i = 0; i < 5; i++) await send(fan.token, `again ${i}`).expect(201);
  });

  it('is per user and per match', async () => {
    const other = await makeUser('Other');
    await ensureMatch({ id: 'm2', title: 'M2', teams: ['C', 'D'] });
    for (let i = 0; i < 5; i++) await send(fan.token, `msg ${i}`).expect(201);
    await send(fan.token, 'blocked').expect(429);

    await send(other.token, 'different user').expect(201);
    await send(fan.token, 'different match', 'm2').expect(201);
  });

  it('counts blocked messages too', async () => {
    for (let i = 0; i < 5; i++) await send(fan.token, 'chutiya').expect(422);
    await send(fan.token, 'clean now').expect(429);
  });
});

describe('moderation', () => {
  it.each(['you are a chutiya', 'F.U.C.K off', 'bhosdike', 'BC umpire'])(
    '422 for %j: not stored and not broadcast',
    async (text) => {
      const { events, off } = watchChat();
      const res = await send(fan.token, text);
      off();

      expect(res.status).toBe(422);
      expect(res.body.error).toMatchObject({
        code: 'MESSAGE_BLOCKED',
        details: [{ reason: 'blocklist' }],
      });
      expect(await Chat.countDocuments()).toBe(0);
      expect(events).toHaveLength(0);
    },
  );

  it('422 when the LLM classifier flags the message', async () => {
    setLlm({ classifyAbuse: async () => ({ abusive: true }) });
    const res = await send(fan.token, 'a polite-sounding insult');
    expect(res.status).toBe(422);
    expect(res.body.error.details).toEqual([{ reason: 'classifier' }]);
    expect(await Chat.countDocuments()).toBe(0);
  });

  it('LLM timeout falls back to the local filter: clean text is accepted', async () => {
    process.env.LLM_MODERATION_TIMEOUT_MS = '50';
    setLlm({ classifyAbuse: () => new Promise(() => {}) }); // never answers

    const res = await send(fan.token, 'great over');
    expect(res.status).toBe(201);
    const stored = await Chat.findOne().lean();
    expect(stored).toMatchObject({ text: 'great over', moderatedBy: 'local-fallback' });
  });

  it('LLM timeout falls back to the local filter: abusive text is still blocked', async () => {
    process.env.LLM_MODERATION_TIMEOUT_MS = '50';
    let calls = 0;
    setLlm({ classifyAbuse: () => (calls++, new Promise(() => {})) });

    await send(fan.token, 'madarchod').expect(422);
    expect(calls).toBe(0); // the local filter answered first
    expect(await Chat.countDocuments()).toBe(0);
  });

  it('stores moderatedBy "llm" when the classifier answers', async () => {
    await send(fan.token, 'shabaash').expect(201);
    expect((await Chat.findOne().lean()).moderatedBy).toBe('llm');
  });
});

describe('GET /api/matches/:id/chat', () => {
  const history = (q = '', matchId = M) => request(app).get(`/api/matches/${matchId}/chat${q}`);

  beforeEach(async () => {
    const base = Date.now() - 100_000;
    await Chat.insertMany(
      Array.from({ length: 60 }, (_, i) => ({
        matchId: M,
        userId: fan.user._id,
        name: 'Fan',
        text: `message ${i}`,
        moderatedBy: 'llm',
        createdAt: new Date(base + i * 1000),
      })),
    );
    await Chat.create({
      matchId: 'other',
      userId: fan.user._id,
      name: 'Fan',
      text: 'elsewhere',
      moderatedBy: 'llm',
    });
  });

  it('returns the latest 50 by default, oldest first', async () => {
    const res = await history().expect(200);
    const texts = res.body.messages.map((m) => m.text);
    expect(texts).toHaveLength(50);
    expect(texts[0]).toBe('message 10');
    expect(texts.at(-1)).toBe('message 59');
    expect(res.body.messages[0]).not.toHaveProperty('moderatedBy');
  });

  it('honours ?limit and caps it at 100', async () => {
    expect((await history('?limit=3')).body.messages.map((m) => m.text)).toEqual([
      'message 57',
      'message 58',
      'message 59',
    ]);
    expect((await history('?limit=500')).body.messages).toHaveLength(60);
  });

  it.each(['abc', '0', '-5', '2.5'])('an invalid limit %j means 50', async (limit) => {
    expect((await history(`?limit=${limit}`)).body.messages).toHaveLength(50);
  });

  it('includes a message right after it is posted, and 404s an unknown match', async () => {
    await send(fan.token, 'latest!').expect(201);
    const res = await history('?limit=1');
    expect(res.body.messages.map((m) => m.text)).toEqual(['latest!']);
    await history('', 'nope').expect(404);
  });
});

describe('chat over WebSocket', () => {
  let srv;
  beforeAll(async () => {
    srv = await startWsServer({ heartbeatMs: 60_000 });
  });
  afterAll(() => srv.close());

  it('delivers accepted messages to watchers and never blocked ones', async () => {
    const watcher = connect(srv.url, { matchId: M, since: 0 });
    try {
      await watcher.waitFor(isLive);
      await send(fan.token, 'chutiya').expect(422);
      await send(fan.token, 'great catch!').expect(201);
      await watcher.waitFor((m) => m.some((x) => x.type === 'chat'));
      await new Promise((r) => setTimeout(r, 100));

      const chats = watcher.messages.filter((x) => x.type === 'chat');
      expect(chats.map((c) => c.message.text)).toEqual(['great catch!']);
    } finally {
      watcher.close();
    }
  });
});
