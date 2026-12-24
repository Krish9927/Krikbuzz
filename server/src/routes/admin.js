import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { sendError } from '../lib/errors.js';
import { runCleanup } from '../jobs/cleanup.js';

const cleanupSchema = z.object({ dryRun: z.boolean() }).strict();

export const adminRouter = Router();
adminRouter.use(requireAuth, requireRole('admin'));

/**
 * Runs the data retention cleanup now. { dryRun: true } only counts what it would delete.
 * 409 when another instance is already running it.
 */
adminRouter.post('/cleanup', async (req, res) => {
  const parsed = cleanupSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => ({
      path: i.path.join('.'),
      message: i.message,
    }));
    return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid request body', details);
  }
  const result = await runCleanup({ dryRun: parsed.data.dryRun });
  if (!result.ran) {
    return sendError(res, 409, 'LOCKED', 'A cleanup is already running, try again soon');
  }
  res.json({ cleanup: result });
});
