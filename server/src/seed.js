import { User } from './models/User.js';
import { hashPassword } from './lib/auth.js';

/** Creates the admin account if it does not exist yet. Returns true when one was created. */
export async function seedAdmin({ email, password }) {
  if (!email || !password) return false;
  const normalized = email.trim().toLowerCase();
  if (await User.exists({ email: normalized })) return false;
  await User.create({
    name: 'Admin',
    email: normalized,
    passwordHash: await hashPassword(password),
    role: 'admin',
  });
  return true;
}
