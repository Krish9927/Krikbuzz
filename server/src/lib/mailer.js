import nodemailer from 'nodemailer';

let mailer = null;

/** The mailer routes use: { send({ to, subject, text, html }) }, or null when email is not set up. */
export const getMailer = () => mailer;
export const setMailer = (next) => {
  mailer = next;
};

/** Sends through SMTP with Nodemailer; null when SMTP_HOST, or the user's password, is not set. */
export function createMailer({ host, port, user, pass, from }) {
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
