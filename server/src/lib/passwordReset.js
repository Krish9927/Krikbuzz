import { createHash, randomBytes } from 'node:crypto';
import { User } from '../models/User.js';
import { hashPassword } from './auth.js';

export const RESET_MINUTES = 30;

const hashToken = (token) => createHash('sha256').update(token).digest('hex');

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/**
 * Stores a new reset token for the account and returns { user, token }, or null when there is none.
 * Only the token's hash is stored, so a leaked database holds no usable links. A new request
 * replaces the previous link. Admins are left out: ADMIN_EMAIL may be a mailbox nobody here owns.
 */
export async function createReset(email) {
  const token = randomBytes(32).toString('base64url');
  const user = await User.findOneAndUpdate(
    { email, role: 'fan' },
    {
      resetTokenHash: hashToken(token),
      resetExpiresAt: new Date(Date.now() + RESET_MINUTES * 60_000),
    },
  );
  return user && { user, token };
}

/** Sets the password if the token is valid, and uses the token up. Returns whether it worked. */
export async function resetPassword(token, password) {
  const user = await User.findOneAndUpdate(
    { resetTokenHash: hashToken(token), resetExpiresAt: { $gt: new Date() } },
    {
      $set: { passwordHash: await hashPassword(password) },
      $unset: { resetTokenHash: 1, resetExpiresAt: 1 },
    },
  );
  return Boolean(user);
}

/** The token sits after the #, which browsers never send to a server, so it stays out of logs. */
export const resetLink = (clientUrl, token) =>
  `${clientUrl.replace(/\/+$/, '')}/reset-password#token=${token}`;

export function resetEmail({ name, link }) {
  const hello = name ? `Hi ${name},` : 'Hi,';
  const intro = 'We got a request to reset your Krikbuzz Live password.';
  const note = `The link works once, for ${RESET_MINUTES} minutes. If you didn't ask for this, ignore this email and your password stays the same.`;
  return {
    subject: 'Reset your Krikbuzz Live password',
    text: `${hello}\n\n${intro} Open this link to choose a new one:\n${link}\n\n${note}\n`,
    html: `<div style="font-family:Segoe UI,Arial,sans-serif;max-width:480px;color:#101b17">
<h1 style="font-size:20px;color:#a81726">Krikbuzz Live</h1>
<p>${escapeHtml(hello)}</p>
<p>${intro}</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;padding:12px 22px;border-radius:999px;background:#a81726;color:#ffffff;font-weight:bold;text-decoration:none">Choose a new password</a></p>
<p style="color:#4b6358">${note}</p>
</div>`,
  };
}
