import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { ensureMatch } from '../src/lib/matches.js';
import { ingestBall } from '../src/lib/ingest.js';
import { buildFacts } from '../src/lib/facts.js';
import {
  askMatch,
  fallbackAnswer,
  numbersGrounded,
  factNumbers,
  REFUSAL,
  ASK_SYSTEM_PROMPT,
} from '../src/ai/ask.js';
import { setLlm, createFakeLlm } from '../src/ai/llm.js';
import { askLimiter } from '../src/routes/matches.js';
import { Ball } from '../src/models/Ball.js';
import { User } from '../src/models/User.js';
import { signToken } from '../src/lib/auth.js';

const app = createApp();
const M = 'ask';
const squads = {
  Hawks: Array.from({ length: 11 }, (_, i) => `Hawk ${String.fromCharCode(65 + i)}`),
  Falcons: Array.from({ length: 11 }, (_, i) => `Falcon ${String.fromCharCode(65 + i)}`),
};

/**
 * A known scenario (worked out by hand):
 *   Over 1 (Falcon G): 4, 1, 6, wd, W, 0, 2   -> 14 runs, 1 wicket
 *   Over 2 (Falcon H): 4, 4, 1, 0              -> 9 runs, in progress
 * Hawk A: 4 + 1 + 4 + 4 + 1 = 14 off 5 balls (3 fours). Hawk B: 6 off 2, out. Hawk C: 2 off 3.
 * Total 23/1 after 1.4 overs, run rate 13.8.
 */
async function playScenario() {
  await ensureMatch({
    id: M,
    title: 'Hawks vs Falcons',
    teams: ['Hawks', 'Falcons'],
    maxOvers: 20,
    squads,
  });
  const outcomes = [
    { runs: 4 },
    { runs: 1 },
    { runs: 6 },
    { extra: 'wide' },
    { wicket: true },
    { runs: 0 },
    { runs: 2 },
    { runs: 4 },
    { runs: 4 },
    { runs: 1 },
    { runs: 0 },
  ];
  for (const o of outcomes) await ingestBall(M, o);
}

/** A well-behaved LLM that answers from the facts it was sent. */
const honestLlm = () => ({
  complete: vi.fn(async ({ prompt }) => {
    const { facts } = JSON.parse(prompt);
    const t = facts.topScorer;
    return `${t.name} is the top scorer with ${t.runs} runs off ${t.balls} balls.`;
  }),
});
const llmSaying = (text) => ({ complete: vi.fn(async () => text) });
const downLlm = () => ({ complete: vi.fn(async () => Promise.reject(new Error('503'))) });

let token;

beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  askLimiter.reset();
  await playScenario();
  const user = await User.create({ name: 'Fan', email: 'fan@x.com', passwordHash: 'x' });
  token = signToken(user);
});
afterEach(() => {
  setLlm(createFakeLlm());
  delete process.env.ASK_TIMEOUT_MS;
});

const ask = (question, t = token, matchId = M) => {
  const req = request(app).post(`/api/matches/${matchId}/ask`).send({ question });
  return t ? req.set('Authorization', `Bearer ${t}`) : req;
};

describe('facts service', () => {
  it('computes the scenario from MongoDB', async () => {
    const facts = await buildFacts(M);

    expect(facts.current).toEqual({
      innings: 1,
      battingTeam: 'Hawks',
      bowlingTeam: 'Falcons',
      runs: 23,
      wickets: 1,
      overs: '1.4',
      runRate: 13.8,
    });
    expect(facts.topScorer).toEqual({ name: 'Hawk A', runs: 14, balls: 5, fours: 3, sixes: 0 });
    expect(facts.topWicketTaker).toEqual({
      name: 'Falcon G',
      wickets: 1,
      runsConceded: 14,
      overs: '1.0',
    });
    expect(facts.boundaries).toEqual({ fours: 3, sixes: 1, total: 4 });
    expect(facts.extras).toBe(1);
    expect(facts.lastOver).toEqual({
      innings: 1,
      over: 1,
      runs: 14,
      wickets: 1,
      bowler: 'Falcon G',
      balls: '4 1 6 wd W . 2',
    });
    expect(facts.innings).toEqual([
      {
        innings: 1,
        battingTeam: 'Hawks',
        runs: 23,
        wickets: 1,
        overs: '1.4',
        runRate: 13.8,
        complete: false,
      },
    ]);
    expect(facts.lastBall).toMatchObject({ label: '1.4', batter: 'Hawk C', bowler: 'Falcon H' });
  });

  it('agrees with a direct aggregation over the stored balls', async () => {
    const balls = await Ball.find({ matchId: M }).lean();
    const byBatter = {};
    for (const b of balls) {
      byBatter[b.batter] ??= { runs: 0, balls: 0 };
      byBatter[b.batter].runs += b.batterRuns;
      if (b.extra !== 'wide') byBatter[b.batter].balls += 1;
    }
    const [name, top] = Object.entries(byBatter).sort((a, b) => b[1].runs - a[1].runs)[0];
    expect((await buildFacts(M)).topScorer).toMatchObject({ name, ...top });
  });

  it('shows the chase in innings 2', async () => {
    await ensureMatch({ id: 'c', title: 'C', teams: ['Hawks', 'Falcons'], maxOvers: 1, squads });
    for (let i = 0; i < 6; i++) await ingestBall('c', { runs: 2 }); // 12, target 13
    await ingestBall('c', { runs: 4 });
    const { current, innings } = await buildFacts('c');
    expect(current).toMatchObject({ innings: 2, target: 13, runsNeeded: 9, ballsLeft: 5 });
    expect(current.requiredRunRate).toBe(10.8);
    expect(innings.map((i) => i.runs)).toEqual([12, 4]);
  });
});

describe('POST /api/matches/:id/ask', () => {
  it('top scorer answer matches the DB', async () => {
    const llm = honestLlm();
    setLlm(llm);
    const res = await ask('Who is the top scorer?');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      answer: 'Hawk A is the top scorer with 14 runs off 5 balls.',
      refused: false,
    });

    // The LLM got the strict prompt and exactly { question, facts }.
    const { system, prompt, temperature } = llm.complete.mock.calls[0][0];
    expect(system).toBe(ASK_SYSTEM_PROMPT);
    expect(system).toContain('CANNOT_ANSWER');
    expect(temperature).toBe(0);
    const sent = JSON.parse(prompt);
    expect(Object.keys(sent)).toEqual(['question', 'facts']);
    expect(sent.question).toBe('Who is the top scorer?');
    expect(sent.facts).toEqual(JSON.parse(JSON.stringify(await buildFacts(M))));
  });

  it('rejects an answer with an invented number', async () => {
    setLlm(llmSaying('Hawk A has scored 99 runs so far.'));
    expect((await ask('How many has Hawk A scored?')).body).toEqual({
      answer: REFUSAL,
      refused: true,
    });
  });

  it('rejects numbers produced by arithmetic the facts do not contain', async () => {
    setLlm(llmSaying('They need 37 more to reach 60.'));
    expect((await ask('How far from 60?')).body.answer).toBe(REFUSAL);
  });

  it('refuses an out-of-scope question when the LLM says CANNOT_ANSWER', async () => {
    setLlm(llmSaying('CANNOT_ANSWER'));
    expect((await ask('Will it rain?')).body).toEqual({ answer: REFUSAL, refused: true });
    setLlm(llmSaying('  CANNOT_ANSWER.  '));
    expect((await ask('Will it rain?')).body).toEqual({ answer: REFUSAL, refused: true });
  });

  it('LLM down: uses the regex fallback with numbers from the DB', async () => {
    const llm = downLlm();
    setLlm(llm);
    const res = await ask('who is the TOP SCORER right now?');
    expect(res.status).toBe(200);
    expect(res.body.answer).toBe('Hawk A is the top scorer with 14 runs off 5 balls.');
    expect(llm.complete).toHaveBeenCalledTimes(1); // no retries
  });

  it('LLM timeout: uses the fallback too', async () => {
    process.env.ASK_TIMEOUT_MS = '50';
    setLlm({ complete: () => new Promise(() => {}) });
    const started = Date.now();
    const res = await ask("What's the score?");
    expect(res.body.answer).toBe('Hawks are 23/1 after 1.4 overs.');
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('LLM down and out of scope: the fallback refuses', async () => {
    setLlm(downLlm());
    expect((await ask('Will it rain?')).body).toEqual({ answer: REFUSAL, refused: true });
  });

  it('401 without a token, 400 for a bad question, 404 for an unknown match', async () => {
    await ask('score?', null).expect(401);
    await ask('', token).expect(400);
    await ask('x'.repeat(301), token).expect(400);
    await ask('score?', token, 'nope').expect(404);
  });

  it('rate limits at 10 per minute per user', async () => {
    setLlm(downLlm());
    for (let i = 0; i < 10; i++) await ask('score?').expect(200);
    const res = await ask('score?');
    expect(res.status).toBe(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);

    const other = await User.create({ name: 'Other', email: 'o@x.com', passwordHash: 'x' });
    await ask('score?', signToken(other)).expect(200);
  });
});

describe('askMatch', () => {
  it('rejects an over-long answer', async () => {
    const facts = await buildFacts(M);
    const llm = llmSaying('Hawk A '.repeat(100));
    expect((await askMatch({ question: 'q', facts, llm })).source).toBe('rejected');
  });

  it('accepts decimals and overs that appear in the facts', async () => {
    const facts = await buildFacts(M);
    const llm = llmSaying('Hawks are scoring at 13.8 an over after 1.4 overs.');
    expect(await askMatch({ question: 'run rate?', facts, llm })).toEqual({
      answer: 'Hawks are scoring at 13.8 an over after 1.4 overs.',
      source: 'llm',
    });
  });
});

describe('numbersGrounded', () => {
  const facts = { a: 14, b: '1.4', c: { d: [6, 'Over 12: 4 1'] } };

  it('collects numbers from values and inside strings', () => {
    expect([...factNumbers(facts)].sort((x, y) => x - y)).toEqual([1, 1.4, 4, 6, 12, 14]);
  });

  it.each([
    ['14 runs off 6', true],
    ['1.4 overs', true],
    ['no numbers at all', true],
    ['15 runs', false],
    ['1.40 overs', true], // same number
    ['14 and 2', false],
  ])('%j -> %s', (answer, expected) => {
    expect(numbersGrounded(answer, facts)).toBe(expected);
  });
});

describe('fallbackAnswer', () => {
  it.each([
    ['Who is the top scorer?', 'Hawk A is the top scorer with 14 runs off 5 balls.'],
    ['most runs?', 'Hawk A is the top scorer with 14 runs off 5 balls.'],
    ['Who has the most wickets?', 'Falcon G has the most wickets: 1 for 14 in 1.0 overs.'],
    ['best bowler?', 'Falcon G has the most wickets: 1 for 14 in 1.0 overs.'],
    ['What is the score?', 'Hawks are 23/1 after 1.4 overs.'],
    ['run rate?', 'Hawks are scoring at 13.8 an over.'],
    ['How many wickets have fallen?', 'Hawks have lost 1 wicket.'],
    ['How many overs?', 'Hawks have batted 1.4 overs.'],
    ['How many fours and sixes?', 'There have been 3 fours and 1 six (4 boundaries).'],
    [
      'What happened in the last over?',
      'Over 1 of innings 1 went for 14 runs and 1 wicket (4 1 6 wd W . 2).',
    ],
    ['first innings total?', 'Innings 1: Hawks 23/1 after 1.4 overs.'],
    ['Who won?', 'No result yet; the match is live.'],
    ['What is the target?', REFUSAL], // no chase yet
    ['Will it rain?', REFUSAL],
    ['Who is the captain?', REFUSAL],
  ])('%j -> %j', async (question, expected) => {
    expect(fallbackAnswer(question, await buildFacts(M))).toBe(expected);
  });

  it('only ever uses numbers that are in the facts', async () => {
    const facts = await buildFacts(M);
    const questions = [
      'top scorer',
      'most wickets',
      'score',
      'run rate',
      'wickets',
      'overs',
      'boundaries',
      'last over',
      'innings total',
      'who won',
    ];
    for (const q of questions) expect(numbersGrounded(fallbackAnswer(q, facts), facts)).toBe(true);
  });
});
