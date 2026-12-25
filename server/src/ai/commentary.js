import { Ball } from '../models/Ball.js';
import { getLlm } from './llm.js';
import { getHub } from '../realtime/hub.js';

export const MAX_WORDS = 20;

/**
 * The only ball fields the LLM sees. Nothing about the match, teams, players, other balls,
 * users or chat goes into the prompt.
 */
export const PROMPT_FIELDS = [
  'label',
  'innings',
  'isLegal',
  'extra',
  'runs',
  'batterRuns',
  'extrasRuns',
  'wicket',
  'dismissal',
  'scoreAfter',
];

export const COMMENTARY_SYSTEM_PROMPT = [
  'You are a lively cricket commentator.',
  'Write ONE line of commentary, at most 20 words, for the single delivery described in JSON.',
  'Use only the facts in the JSON. Do not invent player names, team names, fielders or shots',
  'that the data does not imply. No hashtags, no emojis, no quotes.',
].join(' ');

/** Builds the prompt from ONLY this ball's data. */
export function buildCommentaryPrompt(ball) {
  const facts = {};
  for (const key of PROMPT_FIELDS) {
    if (key === 'dismissal' && !ball.dismissal) continue; // only a wicket has one
    if (ball[key] !== undefined) facts[key] = ball[key];
  }
  return { system: COMMENTARY_SYSTEM_PROMPT, prompt: JSON.stringify(facts) };
}

/** First line, no wrapping quotes, single spaces, at most 20 words. Empty -> null. */
export function cleanCommentary(text) {
  const line = String(text ?? '')
    .split('\n')
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return null;
  const words = line
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .split(/\s+/)
    .filter(Boolean);
  return words.length ? words.slice(0, MAX_WORDS).join(' ') : null;
}

const HOW_OUT = {
  bowled: 'Bowled!',
  caught: 'Caught!',
  lbw: 'Leg before!',
  runout: 'Run out!',
  stumped: 'Stumped!',
};

/** Deterministic fallback line: the same ball always gives the same text. */
export function templateCommentary(ball) {
  const score = `${ball.scoreAfter.runs}/${ball.scoreAfter.wickets}`;
  const at = `${ball.label}:`;
  if (ball.wicket)
    return `${at} WICKET! ${HOW_OUT[ball.dismissal] ?? 'The batter has to go.'} Score ${score}.`;
  if (ball.extra === 'wide') return `${at} Wide, ${ball.runs} added to the total. Score ${score}.`;
  if (ball.extra === 'noball') {
    return `${at} No-ball! ${ball.runs} to the total and a free hit. Score ${score}.`;
  }
  if (ball.extra === 'bye' || ball.extra === 'legbye') {
    const kind = ball.extra === 'bye' ? 'Bye' : 'Leg bye';
    return `${at} ${kind}, ${ball.runs} run${ball.runs === 1 ? '' : 's'} taken. Score ${score}.`;
  }
  if (ball.runs === 6) return `${at} SIX! That sails over the rope. Score ${score}.`;
  if (ball.runs === 4) return `${at} FOUR! Raced away to the boundary. Score ${score}.`;
  if (ball.runs === 0) return `${at} Dot ball, well bowled. Score ${score}.`;
  return `${at} ${ball.runs} run${ball.runs === 1 ? '' : 's'} taken. Score ${score}.`;
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** LLM line within `timeoutMs`, otherwise the template. Never throws. */
export async function generateCommentary(ball, { timeoutMs = 2500, llm = getLlm() } = {}) {
  try {
    const { system, prompt } = buildCommentaryPrompt(ball);
    const raw = await withTimeout(
      Promise.resolve().then(() =>
        llm.complete({ system, prompt, maxTokens: 60, background: true }),
      ),
      timeoutMs,
    );
    const text = cleanCommentary(raw);
    if (text) return { text, source: 'llm' };
  } catch {
    // fall through to the template
  }
  return { text: templateCommentary(ball), source: 'template' };
}

/** Stores the line on its ball and sends it to everyone watching. */
async function saveCommentary(matchId, seq, commentary) {
  await Ball.updateOne({ matchId, seq }, { $set: { commentary } });
  getHub().publish(
    matchId,
    JSON.stringify({ type: 'commentary', matchId, seq, commentary, serverTs: Date.now() }),
  );
}

const asking = new Map(); // "matchId:seq" -> the request in progress, shared by everyone who clicks

/**
 * The AI line for one stored ball, written when a fan asks for it. It is stored and sent to all
 * fans, so a ball costs at most one successful request. Resolves to { commentary, problem }:
 * problem is null, or why this is the predefined line: 'limit' (no AI requests left) or
 * 'unavailable'.
 */
export function aiCommentary(ball, { timeoutMs = 5000, llm = getLlm() } = {}) {
  if (ball.commentary?.source === 'llm') {
    return Promise.resolve({ commentary: ball.commentary, problem: null });
  }
  const key = `${ball.matchId}:${ball.seq}`;
  if (!asking.has(key)) {
    asking.set(
      key,
      askForLine(ball, { timeoutMs, llm }).finally(() => asking.delete(key)),
    );
  }
  return asking.get(key);
}

async function askForLine(ball, { timeoutMs, llm }) {
  let text = null;
  let problem = 'unavailable';
  try {
    const { system, prompt } = buildCommentaryPrompt(ball);
    const request = llm.complete({ system, prompt, maxTokens: 60, background: true });
    text = cleanCommentary(await withTimeout(request, timeoutMs));
  } catch (err) {
    if (err.limited) problem = 'limit';
    console.warn(`[commentary] ${ball.matchId} seq ${ball.seq}: ${err.message}`);
  }
  if (!text) {
    return { commentary: { text: templateCommentary(ball), source: 'template' }, problem };
  }
  const commentary = { text, source: 'llm' };
  await saveCommentary(ball.matchId, ball.seq, commentary);
  return { commentary, problem: null };
}

/**
 * Bounded commentary queue. It runs at most `concurrency` LLM calls at once and keeps at most
 * `maxPending` waiting balls; past that the OLDEST waiting ball is dropped from the LLM and gets
 * the template right away. enqueue() is synchronous and never waits, so it cannot block ingest.
 *
 * With `automatic: false` every ball gets the template at once, and a fan asks for the AI line of a
 * ball with aiCommentary(): AI requests are limited.
 *
 * Each result is stored on the ball (ball.commentary) and published as
 * { type: "commentary", matchId, seq, commentary: { text, source }, serverTs }.
 */
export function createCommentaryQueue({
  concurrency = 2,
  maxPending = 20,
  timeoutMs = 2500,
  automatic = true,
} = {}) {
  const pending = [];
  let running = 0;
  const idleWaiters = [];

  async function finish(job, commentary) {
    try {
      await saveCommentary(job.matchId, job.ball.seq, commentary);
    } catch (err) {
      console.error('[commentary] could not store/publish:', err.message);
    }
  }

  function pump() {
    while (running < concurrency && pending.length > 0) {
      const job = pending.shift();
      running++;
      generateCommentary(job.ball, { timeoutMs })
        .then((commentary) => finish(job, commentary))
        .finally(() => {
          running--;
          pump();
          if (running === 0 && pending.length === 0) idleWaiters.splice(0).forEach((r) => r());
        });
    }
  }

  return {
    enqueue(matchId, ball) {
      if (!automatic) {
        finish({ matchId, ball }, { text: templateCommentary(ball), source: 'template' });
        return;
      }
      pending.push({ matchId, ball });
      while (pending.length > maxPending) {
        const dropped = pending.shift();
        finish(dropped, { text: templateCommentary(dropped.ball), source: 'template' });
      }
      pump();
    },
    get stats() {
      return { running, pending: pending.length };
    },
    /** Resolves when nothing is running or waiting (tests and shutdown). */
    idle() {
      if (running === 0 && pending.length === 0) return Promise.resolve();
      return new Promise((resolve) => idleWaiters.push(resolve));
    },
  };
}

let queue = null; // installed at boot; null means commentary is off (e.g. in most tests)

export const getCommentaryQueue = () => queue;
export const setCommentaryQueue = (next) => {
  queue = next;
};
