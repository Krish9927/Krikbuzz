import { User } from '../models/User.js';
import { verifyToken } from '../lib/auth.js';
import { sendError } from '../lib/errors.js';

/** Requires "Authorization: Bearer <jwt>". Sets req.userId. */
export function requireAuth(req, res, next) {
  const [scheme, token] = (req.get('authorization') || '').split(' ');
  const userId = scheme === 'Bearer' && token ? verifyToken(token) : null;
  if (!userId) return sendError(res, 401, 'UNAUTHORIZED', 'Missing or invalid token');
  req.userId = userId;
  next();
}

/** Use after requireAuth. Re-reads the role from the database so demotions apply at once. */
export function requireRole(role) {
  return async (req, res, next) => {
    const user = await User.findById(req.userId).select('role');
    if (!user) return sendError(res, 401, 'UNAUTHORIZED', 'User no longer exists');
    if (user.role !== role) return sendError(res, 403, 'FORBIDDEN', `Requires role ${role}`);
    next();
  };
}
