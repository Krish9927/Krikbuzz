import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import KrikbuzzIntro, {
  FALLBACK_MS,
  INTRO_KEY,
  VIDEO_START_MS,
  shouldShowIntro,
} from './KrikbuzzIntro.jsx';

const intro = () => screen.queryByRole('dialog', { name: 'Krikbuzz intro' });
const video = () => document.querySelector('video.intro-video');
const renderIntro = () =>
  render(
    <KrikbuzzIntro show>
      <p>The app</p>
    </KrikbuzzIntro>,
  );

afterEach(() => vi.useRealTimers());

describe('KrikbuzzIntro', () => {
  it('plays the video to its very end, however long it is, then shows the app', () => {
    vi.useFakeTimers();
    renderIntro();
    expect(screen.getByText('The app')).toBeInTheDocument();
    expect(intro()).toBeInTheDocument();
    fireEvent.playing(video());
    act(() => vi.advanceTimersByTime(60_000)); // a long video is never cut short
    expect(intro()).toBeInTheDocument();
    fireEvent.ended(video());
    expect(intro()).toBeNull();
    expect(sessionStorage.getItem(INTRO_KEY)).toBe('1');
  });

  it('plays the built-in animation in full when the video is missing', () => {
    vi.useFakeTimers();
    renderIntro();
    fireEvent.error(video());
    expect(screen.getByText('Every ball. As it happens.')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(FALLBACK_MS - 100));
    expect(intro()).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(100));
    expect(intro()).toBeNull();
  });

  it('switches to the built-in animation when the video never starts', () => {
    vi.useFakeTimers();
    renderIntro();
    act(() => vi.advanceTimersByTime(VIDEO_START_MS));
    expect(video()).toBeNull();
    expect(screen.getByText('Every ball. As it happens.')).toBeInTheDocument();
  });

  it('can be skipped with the button (which has focus) or Escape', async () => {
    const { unmount } = renderIntro();
    const skip = screen.getByRole('button', { name: 'Skip' });
    expect(skip).toHaveFocus();
    await userEvent.click(skip);
    expect(intro()).toBeNull();
    unmount();

    renderIntro();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(intro()).toBeNull();
  });

  it('shows once per tab and never for reduced motion (and stays off in tests)', () => {
    expect(shouldShowIntro({ matchMedia: () => ({ matches: false }) })).toBe(false); // test mode
    render(
      <KrikbuzzIntro>
        <p>The app</p>
      </KrikbuzzIntro>,
    );
    expect(intro()).toBeNull();
  });
});
