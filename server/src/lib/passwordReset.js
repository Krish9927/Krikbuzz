import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { getConfig } from '../config.js';
import { User } from '../models/User.js';
import { hashPassword } from './auth.js';

export const RESET_MINUTES = 10;
/** Wrong codes allowed before a new one is needed: there are only a million codes to guess from. */
export const RESET_ATTEMPTS = 5;

/** Keyed, because a plain hash of six digits can be reversed by trying them all. */
const hashCode = (email, code) =>
  createHmac('sha256', getConfig().jwtSecret).update(`reset:${email}:${code}`).digest('hex');

/**
 * Whose password can be reset by email: fans, and an admin whose address also sends the app's
 * emails. Any other ADMIN_EMAIL may be a mailbox nobody here owns.
 */
function resettable(email) {
  const { user, from } = getConfig().smtp;
  const sender = (/<([^>]+)>/.exec(from)?.[1] ?? from) || user;
  const ours = [sender, user].some((s) => s.trim().toLowerCase() === email);
  return { email, role: ours ? { $in: ['fan', 'admin'] } : 'fan' };
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Stores a new random six-digit code for the account and returns { user, code }, or null when
 * there is none. Only the code's hash is stored. A new request replaces the previous code.
 */
export async function createReset(email) {
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const user = await User.findOneAndUpdate(resettable(email), {
    resetCodeHash: hashCode(email, code),
    resetExpiresAt: new Date(Date.now() + RESET_MINUTES * 60_000),
    resetAttempts: 0,
  });
  return user && { user, code };
}

/** Sets the password if the code is right, and uses the code up. Returns whether it worked. */
export async function resetPassword({ email, code, password }) {
  // Counted before the code is compared, so guesses sent at the same time all count.
  const user = await User.findOneAndUpdate(
    {
      ...resettable(email),
      resetCodeHash: { $type: 'string' },
      resetExpiresAt: { $gt: new Date() },
      resetAttempts: { $lt: RESET_ATTEMPTS },
    },
    { $inc: { resetAttempts: 1 } },
  );
  const { resetCodeHash } = user ?? {};
  const given = hashCode(email, code);
  if (!user || !timingSafeEqual(Buffer.from(resetCodeHash), Buffer.from(given))) return false;
  const { modifiedCount } = await User.updateOne(
    { _id: user._id, resetCodeHash },
    {
      $set: { passwordHash: await hashPassword(password) },
      $unset: { resetCodeHash: 1, resetExpiresAt: 1, resetAttempts: 1 },
    },
  );
  return modifiedCount === 1;
}

export function resetEmail({ name, code }) {
  const hello = name ? `Hi ${name},` : 'Hi,';
  const intro = 'We got a request to reset your Krikbuzz Live password.';
  const note = `The code works once, for ${RESET_MINUTES} minutes. If you didn't ask for this, ignore this email and your password stays the same.`;
  return {
    subject: `${code} is your Krikbuzz Live code`,
    text: `${hello}\n\n${intro} Enter this code to choose a new one:\n\n${code}\n\n${note}\n`,
    html: `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;color:#101b17">
<h1 style="font-size:20px;color:#a81726">Krikbuzz Live</h1>
<p>${escapeHtml(hello)}</p>
<p>${intro} Enter this code to choose a new one:</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:8px;color:#a81726">${code}</p>
<p style="color:#4b6358">${note}</p>
</div>`,
  };
}
