import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AskPanel } from './AskPanel.jsx';
import { renderRouted } from '../test/renderRouted.jsx';
import { mockFetch, sentBody } from '../test/fetchMock.js';

const fan = { id: 'u1', name: 'Fan', role: 'fan' };
const input = () => screen.getByRole('textbox', { name: 'Ask about this match' });
const render = (user = fan) => renderRouted(<AskPanel matchId="demo" token="jwt" user={user} />);
const ask = (q) => userEvent.type(input(), `${q}{Enter}`);

beforeEach(() => vi.unstubAllGlobals());
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('AskPanel', () => {
  it('shows the answer to a question', async () => {
    const fetch = mockFetch({
      'POST /api/matches/demo/ask': () => [
        200,
        { answer: 'Hawks are 23/1 after 1.4 overs.', refused: false },
      ],
    });
    render();
    await ask('  What is the score? ');
    expect(await screen.findByTestId('answer')).toHaveTextContent(
      'Hawks are 23/1 after 1.4 overs.',
    );
    expect(screen.getByText('You asked: What is the score?')).toBeInTheDocument();
    expect(sentBody(fetch, '/ask')).toEqual({ question: 'What is the score?' });
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer jwt');
  });

  it('shows a refusal differently', async () => {
    mockFetch({
      'POST /api/matches/demo/ask': () => [
        200,
        {
          answer: "Sorry, I can only answer questions about this match's live stats.",
          refused: true,
        },
      ],
    });
    render();
    await ask('Will it rain?');
    const answer = await screen.findByTestId('answer');
    expect(answer.closest('figure')).toHaveClass('answer-refused');
    expect(screen.getByText(/I only answer questions about this match/)).toBeInTheDocument();
  });

  it('shows a loading state while waiting', async () => {
    let reply;
    mockFetch({ 'POST /api/matches/demo/ask': () => new Promise((r) => (reply = r)) });
    render();
    await ask('Top scorer?');
    expect(screen.getByRole('button', { name: 'Asking…' })).toBeDisabled();
    expect(screen.getByText('Looking at the live stats…')).toBeInTheDocument();
    await act(async () => reply([200, { answer: 'Hawk A, 14.', refused: false }]));
    expect(await screen.findByTestId('answer')).toHaveTextContent('Hawk A, 14.');
    expect(screen.getByRole('button', { name: 'Ask' })).toBeEnabled();
  });

  it('shows errors', async () => {
    mockFetch({ 'POST /api/matches/demo/ask': () => new TypeError('Failed to fetch') });
    render();
    await ask('Score?');
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the server.");
  });

  it('counts down after a 429', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Too many' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '2' },
          }),
      ),
    );
    render();
    await ask('Score?');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many questions. Try again in 2s.',
    );
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.getByRole('button', { name: 'Ask' })).toBeEnabled();
  });

  it('asks guests to log in', () => {
    render(null);
    expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
