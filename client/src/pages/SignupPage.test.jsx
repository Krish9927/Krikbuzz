import { describe, it, expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SignupPage } from './SignupPage.jsx';
import { renderAt } from '../test/renderApp.jsx';
import { mockFetch, sentBody } from '../test/fetchMock.js';
import { STORAGE_KEY } from '../auth/AuthContext.jsx';

const setup = () => {
  renderAt('/signup', <SignupPage />);
  return {
    u: userEvent.setup(),
    name: screen.getByLabelText('Name'),
    email: screen.getByLabelText('Email'),
    password: screen.getByLabelText('Password'),
    submit: screen.getByRole('button', { name: 'Sign up' }),
  };
};

describe('SignupPage', () => {
  it('orders focus name -> email -> password -> submit and describes the hints', async () => {
    const { u, name, email, password, submit } = setup();
    name.focus();
    await u.tab();
    expect(email).toHaveFocus();
    await u.tab();
    expect(password).toHaveFocus();
    await u.tab();
    expect(submit).toHaveFocus();
    expect(password).toHaveAccessibleDescription('At least 8 characters.');
    expect(name).toHaveAccessibleDescription('Shown to other fans in chat and on the leaderboard.');
  });

  it('validates email and password length before calling the server', async () => {
    const fetch = mockFetch({});
    const { u, name, email, password, submit } = setup();
    await u.type(name, 'Rohit');
    await u.type(email, 'fan@example.com');
    await u.type(password, 'short');
    await u.click(submit);

    expect(password).toHaveAttribute('aria-invalid', 'true');
    expect(password).toHaveAccessibleDescription(
      'At least 8 characters. Use at least 8 characters.',
    );
    expect(password).toHaveFocus();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('puts "already registered" (409) on the email field and focuses it', async () => {
    mockFetch({
      'POST /api/auth/signup': () => [
        409,
        { error: { code: 'EMAIL_TAKEN', message: 'Email is already registered' } },
      ],
    });
    const { u, name, email, password, submit } = setup();
    await u.type(name, 'Rohit');
    await u.type(email, 'taken@example.com');
    await u.type(password, 'password123');
    await u.click(submit);

    expect(await screen.findByText('This email is already registered.')).toBeInTheDocument();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveFocus();
  });

  it('maps server validation details (400) onto fields', async () => {
    mockFetch({
      'POST /api/auth/signup': () => [
        400,
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid request body',
            details: [{ path: 'email', message: 'Invalid email address' }],
          },
        },
      ],
    });
    const { u, name, email, password, submit } = setup();
    await u.type(name, 'Rohit');
    await u.type(email, 'odd@example.com');
    await u.type(password, 'password123');
    await u.click(submit);
    expect(await screen.findByText('Invalid email address')).toBeInTheDocument();
  });

  it('signs up, sends only name, email and password, stores the token and goes home', async () => {
    const user = { id: 'u2', name: 'Rohit', email: 'r@example.com', role: 'fan' };
    const fetch = mockFetch({
      'POST /api/auth/signup': () => [201, { token: 'jwt-2', user }],
      'GET /api/me': () => [200, { user }],
    });
    const { u, name, email, password, submit } = setup();
    await u.type(name, ' Rohit ');
    await u.type(email, 'r@example.com');
    await u.type(password, 'password123');
    await u.click(submit);

    expect(await screen.findByText('Home page')).toBeInTheDocument();
    expect(sentBody(fetch, '/api/auth/signup')).toEqual({
      name: 'Rohit',
      email: 'r@example.com',
      password: 'password123',
    });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)).token).toBe('jwt-2');
  });

  it('requires a name', async () => {
    const fetch = mockFetch({});
    const { u, name, email, password, submit } = setup();
    await u.type(name, '  ');
    await u.type(email, 'n@example.com');
    await u.type(password, 'password123');
    await u.click(submit);
    expect(screen.getByText('Enter your name.')).toBeInTheDocument();
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveFocus();
    expect(fetch).not.toHaveBeenCalled();
  });
});
