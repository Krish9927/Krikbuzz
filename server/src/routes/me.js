import { Router } from 'express';
import { User } from '../models/User.js';
import { requireAuth } from '../middleware/auth.js';
import { sendError } from '../lib/errors.js';

export const meRouter = Router();

meRouter.get('/', requireAuth, async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) return sendError(res, 401, 'UNAUTHORIZED', 'User no longer exists');
  res.json({ user: user.toPublic() });
});
