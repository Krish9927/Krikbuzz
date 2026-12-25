import nodemailer from 'nodemailer';

let mailer = null;

/** The mailer routes use: { send({ to, subject, text, html }) }, or null when email is not set up. */
export const getMailer = () => mailer;
export const setMailer = (next) => {
  mailer = next;
};

export const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';

/** "Krikbuzz Live <a@b.c>" or "a@b.c" -> { name?, email }. */
function parseSender(from) {
  const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  if (!m) return { email: from.trim() };
  return { ...(m[1] && { name: m[1] }), email: m[2].trim() };
}

/** Sends over HTTPS with Brevo's API, for hosts that block SMTP (Render's free plan). */
function brevoMailer(apiKey, from, fetchImpl) {
  const sender = parseSender(from);
  return {
    async send({ to, subject, text, html }) {
      const res = await fetchImpl(BREVO_URL, {
        method: 'POST',
        headers: { 'api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sender,
          to: [{ email: to }],
          subject,
          textContent: text,
          ...(html && { htmlContent: html }),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return;
      const reason = await res.json().catch(() => ({}));
      throw new Error(`Brevo HTTP ${res.status} ${reason.message ?? ''}`.trim());
    },
  };
}

/**
 * Brevo's API with BREVO_API_KEY and MAIL_FROM; otherwise SMTP through Nodemailer. null when
 * neither is set up (for SMTP: no SMTP_HOST, or a user without a password).
 */
export function createMailer({
  host,
  port,
  user,
  pass,
  from,
  brevoApiKey,
  fetch: fetchImpl = globalThis.fetch,
}) {
  if (brevoApiKey && (from || user)) return brevoMailer(brevoApiKey, from || user, fetchImpl);
  if (!host || (user && !pass)) return null;
  const transport = nodemailer.createTransport({
    host,
    port,
    secure: port === 465, // other ports start plain and upgrade with STARTTLS
    auth: user ? { user, pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return { send: (message) => transport.sendMail({ from: from || user, ...message }) };
}
