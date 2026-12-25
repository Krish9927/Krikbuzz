import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { sendError } from '../lib/errors.js';
import { getSimulator, MIN_INTERVAL_MS, MAX_INTERVAL_MS } from '../sim/simulator.js';
import { listMatches } from '../lib/matches.js';
import { ballsSince, parseSince } from '../lib/balls.js';
import { Match } from '../models/Match.js';
import { BUCKETS } from '../lib/scoring.js';
import {
  createPrediction,
  leaderboard,
  predictionJson,
  PredictionError,
} from '../lib/predictions.js';
import { postChat, chatHistory, parseLimit, ChatError, MAX_CHAT_CHARS } from '../lib/chat.js';
import { getConfig } from '../config.js';
import { buildFacts } from '../lib/facts.js';
import { askMatch, REFUSAL } from '../ai/ask.js';
import { aiCommentary } from '../ai/commentary.js';
import { Ball } from '../models/Ball.js';
import { createRateLimiter } from '../lib/rateLimit.js';
import { listSummaries } from '../lib/summaries.js';
import { listArchives } from '../lib/archive.js';
import { getSquadView } from '../lib/squad.js';
import { MARKETS } from '../lib/markets.js';
import { pickToss } from '../lib/toss.js';
import { latestAwards } from '../lib/awards.js';

const simulateSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('stop') }),
  z.object({ action: z.literal('reset') }),
  z.object({
    action: z.literal('speed'),
    intervalMs: z.number().int().min(MIN_INTERVAL_MS).max(MAX_INTERVAL_MS),
  }),
]);

const predictionSchema = z
  .object({
    innings: z.union([z.literal(1), z.literal(2)]),
    over: z.number().int().min(0),
    bucket: z.enum(BUCKETS).optional(),
    picks: z
      .object(
        Object.fromEntries(
          Object.entries(MARKETS).map(([k, m]) => [k, z.enum(m.options).optional()]),
        ),
      )
      .strict()
      .optional(),
  })
  .refine((b) => b.bucket || Object.values(b.picks ?? {}).some(Boolean), {
    message: 'Pick at least one prediction',
    path: ['picks'],
  });

// Counted in code points, so an emoji is one character.
const chatSchema = z.object({
  text: z
    .string()
    .trim()
    .refine((t) => t.length > 0, 'Message is empty')
    .refine((t) => [...t].length <= MAX_CHAT_CHARS, `At most ${MAX_CHAT_CHARS} characters`),
});

const askSchema = z.object({ question: z.string().trim().min(1).max(300) });

/** 10 questions per minute per user (across matches). */
export const askLimiter = createRateLimiter({ limit: 10, windowMs: 60_000, name: 'ask' });

/** 10 AI commentary lines per minute per user (across matches). */
export const commentaryLimiter = createRateLimiter({
  limit: 10,
  windowMs: 60_000,
  name: 'commentary',
});

export const matchesRouter = Router();

matchesRouter.post('/:id/ask', requireAuth, async (req, res) => {
  const parsed = askSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid request body', details);
  }
  if (!(await Match.exists({ _id: req.params.id }))) {
    return sendError(res, 404, 'NOT_FOUND', 'Match not found');
  }
  const limit = await askLimiter.hit(req.userId);
  if (!limit.allowed) {
    res.set('Retry-After', String(limit.retryAfterSec));
    return sendError(res, 429, 'RATE_LIMITED', 'Too many questions, try again soon');
  }

  const facts = await buildFacts(req.params.id);
  const { answer, source } = await askMatch({
    question: parsed.data.question,
    facts,
    timeoutMs: getConfig().askTimeoutMs,
  });
  console.log(`[ask] ${req.params.id} source=${source}`);
  // refused lets clients style a refusal without matching on its text.
  res.json({ answer, refused: answer === REFUSAL });
});

matchesRouter.post('/:id/chat', requireAuth, async (req, res) => {
  const parsed = chatSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid request body', details);
  }
  if (!(await Match.exists({ _id: req.params.id }))) {
    return sendError(res, 404, 'NOT_FOUND', 'Match not found');
  }

  try {
    const message = await postChat({
      matchId: req.params.id,
      userId: req.userId,
      text: parsed.data.text,
      llmTimeoutMs: getConfig().llmModerationTimeoutMs,
    });
    res.status(201).json({ message });
  } catch (err) {
    if (!(err instanceof ChatError)) throw err;
    if (err.retryAfterSec) res.set('Retry-After', String(err.retryAfterSec));
    sendError(res, err.status, err.code, err.message, err.details);
  }
});

matchesRouter.get('/:id/chat', async (req, res) => {
  if (!(await Match.exists({ _id: req.params.id }))) {
    return sendError(res, 404, 'NOT_FOUND', 'Match not found');
  }
  res.json({ messages: await chatHistory(req.params.id, parseLimit(req.query.limit)) });
});

matchesRouter.post('/:id/predictions', requireAuth, async (req, res) => {
  const parsed = predictionSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid request body', details);
  }
  const match = await Match.findById(req.params.id).lean();
  if (!match) return sendError(res, 404, 'NOT_FOUND', 'Match not found');

  try {
    const prediction = await createPrediction({ match, userId: req.userId, ...parsed.data });
    res.status(201).json({ prediction: predictionJson(prediction) });
  } catch (err) {
    if (err instanceof PredictionError) return sendError(res, err.status, err.code, err.message);
    throw err;
  }
});

/** Calls the toss, or switches the call, while its predictions are open. */
matchesRouter.post('/:id/toss', requireAuth, async (req, res) => {
  const parsed = z.object({ team: z.string().min(1).max(100) }).safeParse(req.body ?? {});
  if (!parsed.success) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Pick one of the two teams');
  }
  const match = await Match.findById(req.params.id).lean();
  if (!match) return sendError(res, 404, 'NOT_FOUND', 'Match not found');
  try {
    const pick = await pickToss({ match, userId: req.userId, team: parsed.data.team });
    res.json({ prediction: predictionJson(pick) });
  } catch (err) {
    if (err instanceof PredictionError) return sendError(res, err.status, err.code, err.message);
    throw err;
  }
});

matchesRouter.get('/:id/leaderboard', async (req, res) => {
  const match = await Match.findById(req.params.id).select('cycle').lean();
  if (!match) return sendError(res, 404, 'NOT_FOUND', 'Match not found');
  res.json({ leaderboard: await leaderboard(req.params.id, match.cycle) });
});

matchesRouter.get('/:id/summaries', async (req, res) => {
  const match = await Match.findById(req.params.id).select('cycle').lean();
  if (!match) return sendError(res, 404, 'NOT_FOUND', 'Match not found');
  res.json({ summaries: await listSummaries(req.params.id, match.cycle) });
});

/** Top three predictors of the most recent finished match, with their badges and comments. */
matchesRouter.get('/:id/awards', async (req, res) => {
  if (!(await Match.exists({ _id: req.params.id }))) {
    return sendError(res, 404, 'NOT_FOUND', 'Match not found');
  }
  res.json((await latestAwards(req.params.id)) ?? { cycle: null, awards: [] });
});

/** Squads with star ratings and live figures, the conditions and the next ball's matchup. */
matchesRouter.get('/:id/squad', async (req, res) => {
  const view = await getSquadView(req.params.id);
  if (!view) return sendError(res, 404, 'NOT_FOUND', 'Match not found');
  res.json(view);
});

/** Finished cycles of the match ("previous matches"), newest first. */
matchesRouter.get('/:id/archives', async (req, res) => {
  if (!(await Match.exists({ _id: req.params.id }))) {
    return sendError(res, 404, 'NOT_FOUND', 'Match not found');
  }
  res.json({ archives: await listArchives(req.params.id) });
});

matchesRouter.get('/', async (req, res) => {
  res.json({ matches: await listMatches() });
});

matchesRouter.get('/:id/balls', async (req, res) => {
  const matchId = req.params.id;
  if (!(await Match.exists({ _id: matchId }))) {
    return sendError(res, 404, 'NOT_FOUND', 'Match not found');
  }
  res.json({ balls: await ballsSince(matchId, parseSince(req.query.since)) });
});

/** The AI line for one ball, on request. Without AI: the predefined line, and why (`problem`). */
matchesRouter.post('/:id/balls/:seq/commentary', requireAuth, async (req, res) => {
  const seq = Number(req.params.seq);
  if (!Number.isSafeInteger(seq) || seq < 1) {
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid ball number');
  }
  const ball = await Ball.findOne({ matchId: req.params.id, seq }).lean();
  if (!ball) return sendError(res, 404, 'NOT_FOUND', 'Ball not found');
  const limit = await commentaryLimiter.hit(req.userId);
  if (!limit.allowed) {
    res.set('Retry-After', String(limit.retryAfterSec));
    return sendError(res, 429, 'RATE_LIMITED', 'Too many requests, try again soon');
  }
  res.json(await aiCommentary(ball));
});

matchesRouter.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res) => {
  const parsed = simulateSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid request body', details);
  }

  const sim = getSimulator(req.params.id);
  if (!sim) return sendError(res, 404, 'NOT_FOUND', 'No simulator for this match');

  const { action, intervalMs } = parsed.data;
  const simulator =
    action === 'start'
      ? await sim.start()
      : action === 'stop'
        ? await sim.stop()
        : action === 'reset'
          ? await sim.reset()
          : await sim.setSpeed(intervalMs);

  res.json({ simulator });
});
