import { Router } from 'express';
import { z } from 'zod';
import { User } from '../models/User.js';
import { hashPassword, checkPassword, signToken } from '../lib/auth.js';
import { sendError } from '../lib/errors.js';
import { getConfig } from '../config.js';
import { getMailer } from '../lib/mailer.js';
import { createRateLimiter } from '../lib/rateLimit.js';
import { createReset, resetEmail, resetPassword } from '../lib/passwordReset.js';

const email = z.string().trim().toLowerCase().pipe(z.email());

const password = z.string().min(8).max(100);

// z.object strips unknown keys, so a "role" in the body is ignored.
const signupSchema = z.object({
  name: z.string({ error: 'Enter your name.' }).trim().min(1, 'Enter your name.').max(50),
  email,
  password,
});

const loginSchema = z.object({
  email,
  password: z.string().min(1),
});

const forgotSchema = z.object({ email });
const resetSchema = z.object({
  email,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Enter the 6 digits from the email.'),
  password,
});

/** 3 reset emails per 15 minutes per address, counted whether or not it is registered. */
export const forgotLimiter = createRateLimiter({
  limit: 3,
  windowMs: 15 * 60_000,
  name: 'forgot',
});

function validate(schema, body, res) {
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;
  const details = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
  sendError(res, 400, 'VALIDATION_ERROR', 'Invalid request body', details);
  return null;
}

export const authRouter = Router();

authRouter.post('/signup', async (req, res) => {
  const data = validate(signupSchema, req.body, res);
  if (!data) return;

  if (await User.exists({ email: data.email })) {
    return sendError(res, 409, 'EMAIL_TAKEN', 'Email is already registered');
  }

  let user;
  try {
    user = await User.create({
      name: data.name,
      email: data.email,
      passwordHash: await hashPassword(data.password),
      role: 'fan',
    });
  } catch (err) {
    // Two signups racing past the check above.
    if (err.code === 11000)
      return sendError(res, 409, 'EMAIL_TAKEN', 'Email is already registered');
    throw err;
  }

  res.status(201).json({ token: signToken(user), user: user.toPublic() });
});

authRouter.post('/login', async (req, res) => {
  const data = validate(loginSchema, req.body, res);
  if (!data) return;

  const user = await User.findOne({ email: data.email });
  if (!user || !(await checkPassword(data.password, user.passwordHash))) {
    return sendError(res, 401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }

  res.json({ token: signToken(user), user: user.toPublic() });
});

// Always the same answer, sent before the email goes out, so neither the reply nor its timing
// tells whether an address is registered.
authRouter.post('/forgot-password', async (req, res) => {
  const data = validate(forgotSchema, req.body, res);
  if (!data) return;

  const { development } = getConfig();
  const mailer = getMailer();
  if (!mailer && !development) {
    return sendError(res, 503, 'EMAIL_UNAVAILABLE', "Password reset isn't available right now");
  }
  const limit = await forgotLimiter.hit(data.email);
  if (!limit.allowed) {
    res.set('Retry-After', String(limit.retryAfterSec));
    return sendError(res, 429, 'RATE_LIMITED', 'Too many reset requests. Try again in 15 minutes.');
  }

  const reset = await createReset(data.email);
  // A developer's own server says what is wrong; anywhere else that would tell who is registered.
  if (!reset && development) return res.json({ ok: true, noAccount: true });
  if (!mailer) {
    console.log(
      `[mail] Email is not set up (SMTP_HOST, SMTP_PASS). Password reset code: ${reset.code}`,
    );
    return res.json({ ok: true, printed: true });
  }
  res.json({ ok: true });
  if (!reset) return;

  try {
    await mailer.send({
      to: reset.user.email,
      ...resetEmail({ name: reset.user.name, code: reset.code }),
    });
  } catch (err) {
    console.error(`[mail] Could not send the password reset email: ${err.message}`);
  }
});

authRouter.post('/reset-password', async (req, res) => {
  const data = validate(resetSchema, req.body, res);
  if (!data) return;
  if (!(await resetPassword(data))) {
    return sendError(res, 400, 'INVALID_RESET_CODE', 'That code is wrong or has expired');
  }
  res.json({ ok: true });
});
