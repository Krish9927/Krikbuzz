import { once } from 'node:events';
import { createServer } from 'node:net';
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { BREVO_URL, createMailer, setMailer } from '../src/lib/mailer.js';
import { forgotLimiter } from '../src/routes/auth.js';
import { RESET_ATTEMPTS, resetEmail } from '../src/lib/passwordReset.js';
import { seedAdmin } from '../src/seed.js';

const app = createApp();
const fan = { name: 'Rohit', email: 'fan@example.com', password: 'password123' };
const post = (path, body) => request(app).post(`/api/auth/${path}`).send(body);
const forgot = (email = fan.email) => post('forgot-password', { email });
const codeIn = (mail) => mail.text.match(/^\d{6}$/m)[0];
const reset = (code, password = 'newpass456', email = fan.email) =>
  post('reset-password', { email, code, password });
/** Another code than the right one. */
const wrong = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

let sent;
beforeAll(startDb);
afterAll(stopDb);
beforeEach(async () => {
  await clearDb();
  forgotLimiter.reset();
  sent = [];
  setMailer({ send: async (mail) => sent.push(mail) });
  await post('signup', fan).expect(201);
});
afterEach(() => {
  setMailer(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('forgot and reset password', () => {
  it('emails a six-digit code that sets a new password, once', async () => {
    await forgot(' FAN@example.com ').expect(200, { ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(fan.email);

    const code = codeIn(sent[0]);
    expect(sent[0].html).toContain(code);
    const stored = await User.findOne({ email: fan.email }).lean();
    expect(stored.resetCodeHash).toHaveLength(64);

    await reset(code).expect(200, { ok: true });
    await post('login', { email: fan.email, password: fan.password }).expect(401);
    await post('login', { email: fan.email, password: 'newpass456' }).expect(200);

    const again = await reset(code, 'another789').expect(400);
    expect(again.body.error.code).toBe('INVALID_RESET_CODE');
  });

  it('answers the same for an unknown email and sends nothing', async () => {
    await forgot('nobody@example.com').expect(200, { ok: true });
    expect(sent).toHaveLength(0);
  });

  it('never emails a code for an admin account', async () => {
    await seedAdmin({ email: 'admin@example.com', password: 'adminpass123' });
    await forgot('admin@example.com').expect(200, { ok: true });
    expect(sent).toHaveLength(0);
  });

  it('resets an admin whose address sends the emails', async () => {
    vi.stubEnv('MAIL_FROM', 'Krikbuzz Live <Admin@example.com>');
    await seedAdmin({ email: 'admin@example.com', password: 'adminpass123' });
    await seedAdmin({ email: 'other@example.com', password: 'adminpass123' });
    await forgot('other@example.com').expect(200);
    expect(sent).toHaveLength(0);
    await forgot('admin@example.com').expect(200);
    await reset(codeIn(sent[0]), 'newpass456', 'admin@example.com').expect(200);
    const res = await post('login', { email: 'admin@example.com', password: 'newpass456' });
    expect(res.body.user.role).toBe('admin');
  });

  it('refuses expired and replaced codes, and those of another account', async () => {
    await forgot();
    await forgot();
    const [first, second] = sent.map(codeIn);
    if (first !== second) await reset(first).expect(400);
    await post('signup', { ...fan, email: 'other@example.com' }).expect(201);
    await reset(second, 'newpass456', 'other@example.com').expect(400);
    await User.updateOne({ email: fan.email }, { resetExpiresAt: new Date(Date.now() - 1) });
    await reset(second).expect(400);
    await post('login', fan).expect(200);
  });

  it('stops accepting a code after too many wrong ones, also sent at once', async () => {
    await forgot();
    const code = codeIn(sent[0]);
    await Promise.all(Array.from({ length: RESET_ATTEMPTS }, () => reset(wrong(code)).expect(400)));
    await reset(code).expect(400);
    await forgot();
    await reset(codeIn(sent[1])).expect(200);
  });

  it('validates the email and the new password', async () => {
    await forgot('nope').expect(400);
    const res = await reset('123456', 'short').expect(400);
    expect(res.body.error.details[0].path).toBe('password');
    const bad = await reset('12345').expect(400);
    expect(bad.body.error.details[0].path).toBe('code');
  });

  it('limits requests per email, registered or not', async () => {
    for (const email of [fan.email, 'nobody@example.com']) {
      for (let i = 0; i < 3; i++) await forgot(email).expect(200);
      const res = await forgot(email).expect(429);
      expect(Number(res.get('Retry-After'))).toBeGreaterThan(0);
    }
  });

  it('still answers 200 when the mail server fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    setMailer({ send: () => Promise.reject(new Error('smtp down')) });
    await forgot().expect(200);
    await vi.waitFor(() =>
      expect(error).toHaveBeenCalledWith(expect.stringContaining('smtp down')),
    );
  });

  it('without email settings: prints the code in development, 503 anywhere else', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    setMailer(null);
    vi.stubEnv('NODE_ENV', 'production');
    await forgot().expect(503);
    expect(log).not.toHaveBeenCalled();
    vi.stubEnv('NODE_ENV', 'development');
    await forgot().expect(200, { ok: true, printed: true });
    expect(log).toHaveBeenCalledWith(expect.stringMatching(/reset code: \d{6}$/));
    await forgot('nobody@example.com').expect(200, { ok: true, noAccount: true });
  });

  it('escapes the name in the HTML email', () => {
    expect(resetEmail({ name: '<b>x</b>', code: '123456' }).html).not.toContain('<b>');
  });
});

describe('createMailer', () => {
  it('is null without a host, or with a user but no password', () => {
    expect(createMailer({ host: '' })).toBeNull();
    expect(createMailer({ host: 'smtp.example.com', user: 'a', pass: '' })).toBeNull();
  });

  it('sends through the Brevo API when it has a key, and reports a refusal', async () => {
    const fetch = vi.fn(async () => ({ ok: true }));
    const settings = { host: 'smtp.x', brevoApiKey: 'k', from: 'Krikbuzz Live <a@b.co>', fetch };
    await createMailer(settings).send({ to: 'fan@b.co', subject: 'Hi', text: 'T', html: '<p>' });
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(BREVO_URL);
    expect(init.headers['api-key']).toBe('k');
    expect(JSON.parse(init.body)).toEqual({
      sender: { name: 'Krikbuzz Live', email: 'a@b.co' },
      to: [{ email: 'fan@b.co' }],
      subject: 'Hi',
      textContent: 'T',
      htmlContent: '<p>',
    });
    fetch.mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ message: 'Key not found' }),
    });
    await expect(
      createMailer(settings).send({ to: 'x@b.co', subject: 'Hi', text: 'T' }),
    ).rejects.toThrow('Brevo HTTP 401 Key not found');
  });

  it('delivers over SMTP', async () => {
    let received = '';
    let inData = false;
    const smtp = createServer((socket) => {
      socket.write('220 test\r\n');
      socket.on('data', (chunk) => {
        const text = chunk.toString();
        if (inData) {
          received += text;
          if (received.endsWith('\r\n.\r\n')) {
            inData = false;
            socket.write('250 ok\r\n');
          }
        } else if (text.startsWith('DATA')) {
          inData = true;
          socket.write('354 go\r\n');
        } else if (text.startsWith('QUIT')) socket.end('221 bye\r\n');
        else socket.write('250 ok\r\n');
      });
      socket.on('error', () => {});
    }).listen(0, '127.0.0.1');
    await once(smtp, 'listening');
    const mailer = createMailer({
      host: '127.0.0.1',
      port: smtp.address().port,
      from: 'Krikbuzz <no-reply@example.com>',
    });
    await mailer.send({ to: 'fan@example.com', subject: 'Howzat', text: 'Hello' });
    smtp.close();
    expect(received).toContain('From: Krikbuzz <no-reply@example.com>');
    expect(received).toContain('Subject: Howzat');
  });
});
