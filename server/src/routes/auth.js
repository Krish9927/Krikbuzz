import { Router } from 'express';
import { z } from 'zod';
import { User } from '../models/User.js';
import { hashPassword, checkPassword, signToken } from '../lib/auth.js';
import { sendError } from '../lib/errors.js';

const email = z.string().trim().toLowerCase().pipe(z.email());

// z.object strips unknown keys, so a "role" in the body is ignored.
const signupSchema = z.object({
  name: z.string().trim().max(50).optional(),
  email,
  password: z.string().min(8).max(100),
});

const loginSchema = z.object({
  email,
  password: z.string().min(1),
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
      name: data.name ?? '',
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
