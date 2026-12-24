import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Header } from './Header.jsx';
import { START_MS } from './LogoutCatch.jsx';
import { AuthProvider, STORAGE_KEY } from '../auth/AuthContext.jsx';

const farewell = () => screen.queryByRole('dialog', { name: 'You are logged out' });
const video = () => farewell().querySelector('video');

function logOut() {
  render(
    <MemoryRouter>
      <AuthProvider>
        <Header />
      </AuthProvider>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
}

beforeEach(() => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 't', user: { name: 'Asha Rao' } }));
  vi.stubGlobal('fetch', () => new Promise(() => {})); // /api/me never answers
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('Header log out', () => {
  it('logs out at once and plays the catch until it ends', () => {
    vi.useFakeTimers();
    logOut();
    expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
    expect(screen.getByText('Goodbye, Asha Rao')).toBeInTheDocument();
    expect(video().getAttribute('src')).toBe('/clips/red/caught.mp4');
    fireEvent.playing(video());
    act(() => vi.advanceTimersByTime(START_MS * 2)); // a playing video is not cut short
    expect(farewell()).toBeInTheDocument();
    fireEvent.ended(video());
    expect(farewell()).toBeNull();
    expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });

  it('gets out of the way when the video fails or never starts', () => {
    vi.useFakeTimers();
    logOut();
    act(() => vi.advanceTimersByTime(START_MS));
    expect(farewell()).toBeNull();
  });

  it('can be skipped with the button or Escape', () => {
    logOut();
    expect(screen.getByRole('button', { name: 'Skip' })).toHaveFocus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(farewell()).toBeNull();
  });

  it('only logs out when the user prefers reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    logOut();
    expect(farewell()).toBeNull();
    expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
  });
});
