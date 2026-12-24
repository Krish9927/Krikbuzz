import { once } from 'node:events';
import { createServer } from 'node:net';
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import { startDb, clearDb, stopDb } from './helpers/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { createMailer, setMailer } from '../src/lib/mailer.js';
import { forgotLimiter } from '../src/routes/auth.js';
import { resetEmail } from '../src/lib/passwordReset.js';
import { seedAdmin } from '../src/seed.js';

const app = createApp();
const fan = { name: 'Rohit', email: 'fan@example.com', password: 'password123' };
const post = (path, body) => request(app).post(`/api/auth/${path}`).send(body);
const forgot = (email = fan.email) => post('forgot-password', { email });
const tokenIn = (mail) => mail.text.match(/\/reset-password#token=(\S+)/)[1];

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
  it('emails a link that sets a new password, once', async () => {
    vi.stubEnv('CLIENT_URL', 'https://krikbuzz.example/');
    await forgot(' FAN@example.com ').expect(200, { ok: true });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(fan.email);
    expect(sent[0].text).toContain('https://krikbuzz.example/reset-password#token=');

    const token = tokenIn(sent[0]);
    const stored = await User.findOne({ email: fan.email }).lean();
    expect(JSON.stringify(stored)).not.toContain(token);

    await post('reset-password', { token, password: 'newpass456' }).expect(200, { ok: true });
    await post('login', { email: fan.email, password: fan.password }).expect(401);
    await post('login', { email: fan.email, password: 'newpass456' }).expect(200);

    const again = await post('reset-password', { token, password: 'another789' }).expect(400);
    expect(again.body.error.code).toBe('INVALID_RESET_TOKEN');
  });

  it('answers the same for an unknown email and sends nothing', async () => {
    await forgot('nobody@example.com').expect(200, { ok: true });
    expect(sent).toHaveLength(0);
  });

  it('never emails a link for an admin account', async () => {
    await seedAdmin({ email: 'admin@example.com', password: 'adminpass123' });
    await forgot('admin@example.com').expect(200, { ok: true });
    expect(sent).toHaveLength(0);
  });

  it('refuses expired, replaced and made-up tokens', async () => {
    await forgot();
    await forgot();
    const [first, second] = sent.map(tokenIn);
    await post('reset-password', { token: first, password: 'newpass456' }).expect(400);
    await User.updateOne({ email: fan.email }, { resetExpiresAt: new Date(Date.now() - 1) });
    await post('reset-password', { token: second, password: 'newpass456' }).expect(400);
    await post('reset-password', { token: 'made-up', password: 'newpass456' }).expect(400);
    await post('login', fan).expect(200);
  });

  it('validates the email and the new password', async () => {
    await forgot('nope').expect(400);
    const res = await post('reset-password', { token: 'x', password: 'short' }).expect(400);
    expect(res.body.error.details[0].path).toBe('password');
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

  it('without email settings: prints the link in development, 503 anywhere else', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    setMailer(null);
    vi.stubEnv('NODE_ENV', 'production');
    await forgot().expect(503);
    expect(log).not.toHaveBeenCalled();
    vi.stubEnv('NODE_ENV', 'development');
    await forgot().expect(200);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('/reset-password#token='));
  });

  it('escapes the name in the HTML email', () => {
    expect(resetEmail({ name: '<b>x</b>', link: 'http://a' }).html).not.toContain('<b>');
  });
});

describe('createMailer', () => {
  it('is null without a host', () => expect(createMailer({ host: '' })).toBeNull());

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
