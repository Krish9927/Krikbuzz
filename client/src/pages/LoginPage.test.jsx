import { describe, it, expect } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LoginPage } from './LoginPage.jsx';
import { renderAt } from '../test/renderApp.jsx';
import { mockFetch, sentBody } from '../test/fetchMock.js';
import { STORAGE_KEY } from '../auth/AuthContext.jsx';

const user = { id: 'u1', name: 'Fan', email: 'fan@example.com', role: 'fan' };
const setup = () => {
  renderAt('/login', <LoginPage />);
  return {
    u: userEvent.setup(),
    email: screen.getByLabelText('Email'),
    password: screen.getByLabelText('Password'),
    submit: screen.getByRole('button', { name: 'Log in' }),
  };
};

describe('LoginPage', () => {
  it('has labelled fields in a sensible focus order', async () => {
    const { u, email, password, submit } = setup();
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('autocomplete', 'email');
    expect(password).toHaveAttribute('autocomplete', 'current-password');

    await u.tab(); // first stop on the page
    expect(document.activeElement).toBe(email);
    await u.tab();
    expect(document.activeElement).toBe(password);
    await u.tab();
    expect(document.activeElement).toBe(submit);
  });

  it('shows field errors, links them to the inputs and focuses the first one', async () => {
    const fetch = mockFetch({});
    const { u, email, password, submit } = setup();
    await u.click(submit);

    expect(screen.getByText('Enter your email.')).toBeInTheDocument();
    expect(screen.getByText('Enter your password.')).toBeInTheDocument();
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAccessibleDescription('Enter your email.');
    expect(password).toHaveAccessibleDescription('Enter your password.');
    expect(email).toHaveFocus();
    expect(fetch).not.toHaveBeenCalled();

    await u.type(email, 'nope');
    await u.click(submit);
    expect(screen.getByText('Enter a valid email, like name@example.com.')).toBeInTheDocument();
  });

  it('clears a field error as soon as the user edits that field', async () => {
    mockFetch({});
    const { u, email, submit } = setup();
    await u.click(submit);
    await u.type(email, 'a');
    expect(email).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByText('Enter your email.')).not.toBeInTheDocument();
  });

  it('shows a clear message for wrong credentials and lets the user retry', async () => {
    mockFetch({
      'POST /api/auth/login': () => [
        401,
        { error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect' } },
      ],
    });
    const { u, email, password, submit } = setup();
    await u.type(email, 'fan@example.com');
    await u.type(password, 'wrongpass');
    await u.click(submit);

    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.');
    expect(submit).toBeEnabled();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
  });

  it('shows a network error when the server is unreachable', async () => {
    mockFetch({ 'POST /api/auth/login': () => new TypeError('Failed to fetch') });
    const { u, email, password, submit } = setup();
    await u.type(email, 'fan@example.com');
    await u.type(password, 'password123');
    await u.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the server");
  });

  it('logs in, stores the token and goes home', async () => {
    let release;
    const fetch = mockFetch({
      'POST /api/auth/login': () =>
        new Promise((r) => {
          release = () => r([200, { token: 'jwt-1', user }]);
        }),
      'GET /api/me': () => [200, { user }],
    });
    const { u, email, password, submit } = setup();
    await u.type(email, '  fan@example.com ');
    await u.type(password, 'password123');
    await u.click(submit);

    // While waiting: the button is disabled and says so.
    expect(screen.getByRole('button', { name: 'Logging in…' })).toBeDisabled();
    release();

    expect(await screen.findByText('Home page')).toBeInTheDocument();
    expect(sentBody(fetch, '/api/auth/login')).toEqual({
      email: 'fan@example.com',
      password: 'password123',
    });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY))).toEqual({ token: 'jwt-1', user });
  });

  it('drops a stored token that the server rejects', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'old', user }));
    mockFetch({ 'GET /api/me': () => [401, { error: { code: 'UNAUTHORIZED', message: 'x' } }] });
    setup();
    await waitFor(() => expect(localStorage.getItem(STORAGE_KEY)).toBeNull());
  });
});
