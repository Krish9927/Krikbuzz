import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthProvider } from '../auth/AuthContext.jsx';
import { LoginPage } from './LoginPage.jsx';
import { ForgotPasswordPage } from './ForgotPasswordPage.jsx';
import { ResetPasswordPage } from './ResetPasswordPage.jsx';
import { mockFetch, sentBody } from '../test/fetchMock.js';

const open = (url) => {
  render(
    <MemoryRouter initialEntries={[url]}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
  return userEvent.setup();
};
const FORGOT = '/api/auth/forgot-password';
const RESET = '/api/auth/reset-password';

describe('forgot password', () => {
  it('is reached from the login page and confirms without saying if the account exists', async () => {
    const fetch = mockFetch({ [`POST ${FORGOT}`]: () => [200, { ok: true }] });
    const u = open('/login');
    await u.click(screen.getByRole('link', { name: 'Forgot password?' }));
    await u.type(screen.getByLabelText('Email'), ' fan@example.com ');
    await u.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByRole('status')).toHaveTextContent(
      'If fan@example.com has an account',
    );
    expect(sentBody(fetch, FORGOT)).toEqual({ email: 'fan@example.com' });
  });

  it('checks the email first and shows server errors', async () => {
    const fetch = mockFetch({
      [`POST ${FORGOT}`]: () => [429, { error: { code: 'RATE_LIMITED', message: 'Slow down' } }],
    });
    const u = open('/forgot-password');
    await u.click(screen.getByRole('button', { name: 'Send code' }));
    expect(screen.getByText('Enter your email.')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    await u.type(screen.getByLabelText('Email'), 'fan@example.com');
    await u.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Slow down');
  });
});

describe('reset password', () => {
  const askForCode = async (routes, reply = { ok: true }) => {
    const fetch = mockFetch({ [`POST ${FORGOT}`]: () => [200, reply], ...routes });
    const u = open('/forgot-password');
    await u.type(screen.getByLabelText('Email'), 'fan@example.com');
    await u.click(screen.getByRole('button', { name: 'Send code' }));
    await screen.findByLabelText('6-digit code');
    return { fetch, u };
  };
  const save = (u) => u.click(screen.getByRole('button', { name: 'Save new password' }));

  it('sends the code and the new password, and returns to login with a notice', async () => {
    const { fetch, u } = await askForCode({ [`POST ${RESET}`]: () => [200, { ok: true }] });
    await u.type(screen.getByLabelText('6-digit code'), '12');
    await u.type(screen.getByLabelText('New password'), 'short');
    await save(u);
    expect(screen.getByText('Enter the 6 digits from the email.')).toBeInTheDocument();
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    await u.type(screen.getByLabelText('6-digit code'), '3 456');
    await u.type(screen.getByLabelText('New password'), 'er-no-more');
    await save(u);
    expect(await screen.findByText(/Your password is changed/)).toBeInTheDocument();
    expect(sentBody(fetch, RESET)).toEqual({
      email: 'fan@example.com',
      code: '123456',
      password: 'shorter-no-more',
    });
  });

  it('says so when the code is refused, and offers a new one', async () => {
    const { u } = await askForCode({
      [`POST ${RESET}`]: () => [400, { error: { code: 'INVALID_RESET_CODE', message: 'x' } }],
    });
    await u.type(screen.getByLabelText('6-digit code'), '123456');
    await u.type(screen.getByLabelText('New password'), 'password123');
    await save(u);
    expect(await screen.findByText(/That code is wrong or has expired/)).toBeInTheDocument();
    await u.click(screen.getByRole('link', { name: 'Send a new code' }));
    expect(screen.getByRole('button', { name: 'Send code' })).toBeInTheDocument();
  });

  it('points to the server terminal when no email was sent', async () => {
    await askForCode({}, { ok: true, printed: true });
    expect(screen.getByRole('status')).toHaveTextContent('the code is in the server terminal');
  });

  it('says so when a development server has no such account', async () => {
    mockFetch({ [`POST ${FORGOT}`]: () => [200, { ok: true, noAccount: true }] });
    const u = open('/forgot-password');
    await u.type(screen.getByLabelText('Email'), 'fan@example.com');
    await u.click(screen.getByRole('button', { name: 'Send code' }));
    expect(await screen.findByText(/No account here has this email/)).toBeInTheDocument();
  });

  it('starts from the email step when opened directly', () => {
    open('/reset-password');
    expect(screen.getByRole('button', { name: 'Send code' })).toBeInTheDocument();
  });
});
