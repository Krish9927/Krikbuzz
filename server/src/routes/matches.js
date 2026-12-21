import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { sendError } from '../lib/errors.js';
import { getSimulator, MIN_INTERVAL_MS, MAX_INTERVAL_MS } from '../sim/simulator.js';
import { listMatches } from '../lib/matches.js';
import { ballsSince, parseSince } from '../lib/balls.js';
import { Match } from '../models/Match.js';

const simulateSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('start') }),
  z.object({ action: z.literal('stop') }),
  z.object({ action: z.literal('reset') }),
  z.object({
    action: z.literal('speed'),
    intervalMs: z.number().int().min(MIN_INTERVAL_MS).max(MAX_INTERVAL_MS),
  }),
]);

export const matchesRouter = Router();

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
