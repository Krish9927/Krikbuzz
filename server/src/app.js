import express from 'express';
import { authRouter } from './routes/auth.js';
import { meRouter } from './routes/me.js';
import { matchesRouter } from './routes/matches.js';
import { adminRouter } from './routes/admin.js';
import { sendError } from './lib/errors.js';
import { cors, originMatcher } from './middleware/cors.js';

/** corsOrigins: the CORS_ORIGINS list; empty means same-origin only (no CORS headers). */
export function createApp({ extend, corsOrigins = process.env.CORS_ORIGINS } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(cors(originMatcher(corsOrigins)));
  app.use(express.json());

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok' });
  });
  app.use('/api/auth', authRouter);
  app.use('/api/me', meRouter);
  app.use('/api/matches', matchesRouter);
  app.use('/api/admin', adminRouter);

  // Lets tests mount extra routes before the 404 and error handlers.
  extend?.(app);

  app.use((req, res) => sendError(res, 404, 'NOT_FOUND', 'Route not found'));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return sendError(res, 400, 'VALIDATION_ERROR', 'Body is not valid JSON');
    }
    console.error(err);
    sendError(res, 500, 'INTERNAL', 'Something went wrong');
  });

  return app;
}
