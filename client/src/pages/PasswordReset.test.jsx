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
    await u.click(screen.getByRole('button', { name: 'Send reset link' }));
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
    await u.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(screen.getByText('Enter your email.')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    await u.type(screen.getByLabelText('Email'), 'fan@example.com');
    await u.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Slow down');
  });
});

describe('reset password', () => {
  it('sends the token from the link and returns to login with a notice', async () => {
    const fetch = mockFetch({ [`POST ${RESET}`]: () => [200, { ok: true }] });
    const u = open('/reset-password#token=abc_-1');
    await u.type(screen.getByLabelText('New password'), 'short');
    await u.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(screen.getByText('Use at least 8 characters.')).toBeInTheDocument();
    await u.type(screen.getByLabelText('New password'), 'er-no-more');
    await u.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(await screen.findByText(/Your password is changed/)).toBeInTheDocument();
    expect(sentBody(fetch, RESET)).toEqual({ token: 'abc_-1', password: 'shorter-no-more' });
  });

  it('offers a new link when the token is missing or refused', async () => {
    mockFetch({
      [`POST ${RESET}`]: () => [400, { error: { code: 'INVALID_RESET_TOKEN', message: 'x' } }],
    });
    const u = open('/reset-password#token=old');
    await u.type(screen.getByLabelText('New password'), 'password123');
    await u.click(screen.getByRole('button', { name: 'Save new password' }));
    await u.click(await screen.findByRole('link', { name: 'Get a new link' }));
    expect(screen.getByRole('button', { name: 'Send reset link' })).toBeInTheDocument();
  });
});
