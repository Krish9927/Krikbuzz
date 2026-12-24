import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RecentOvers } from './RecentOvers.jsx';
import { recentOvers } from './score.js';
import { delivery, summary } from '../test/cricket.js';
import { mockFetch } from '../test/fetchMock.js';

/** `overs` full overs of 6 legal balls from over `from`, seqs from `seq`, 1 run each. */
function overs(from, count, seq = 1) {
  const out = [];
  for (let o = from; o < from + count; o++) {
    for (let b = 1; b <= 6; b++)
      out.push(delivery(seq++, { over: o, ball: b, bowler: `Bowler ${o + 1}` }));
  }
  return out;
}

const shownOvers = () =>
  screen.getAllByRole('list', { name: /^Over \d+$/ }).map((l) => l.getAttribute('aria-label'));

describe('recentOvers', () => {
  it('groups the innings in progress by over, newest first, with runs and bowler', () => {
    const balls = [...overs(0, 2), delivery(13, { over: 2, ball: 1, runs: 4, bowler: 'Bowler 3' })];
    const groups = recentOvers(summary(), balls);
    expect(groups.map((g) => g.over)).toEqual([2, 1, 0]);
    expect(groups[0]).toMatchObject({ runs: 4, bowler: 'Bowler 3', complete: false });
    expect(groups[1]).toMatchObject({ runs: 6, complete: true });
  });

  it('merges older balls without duplicates and ignores other innings', () => {
    const balls = overs(1, 1, 7);
    const older = [...overs(0, 1), delivery(7, { over: 1, ball: 1 }), delivery(99, { innings: 2 })];
    expect(recentOvers(summary(), balls, older).map((g) => [g.over, g.balls.length])).toEqual([
      [1, 6],
      [0, 6],
    ]);
  });
});

describe('RecentOvers', () => {
  it('shows the last two overs, more on "View more", and collapses on "Show less"', async () => {
    render(<RecentOvers match={summary()} balls={overs(0, 8)} />);
    expect(shownOvers()).toEqual(['Over 8', 'Over 7']);
    expect(screen.getByText('Bowler 8')).toBeInTheDocument();
    expect(screen.getAllByText('6 runs')).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: 'View more' }));
    expect(shownOvers()).toEqual(['Over 8', 'Over 7', 'Over 6', 'Over 5', 'Over 4', 'Over 3']);
    await userEvent.click(screen.getByRole('button', { name: 'View more' }));
    expect(shownOvers()).toHaveLength(8);
    // Everything is shown and over 1 is loaded: nothing more to see.
    expect(screen.queryByRole('button', { name: 'View more' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(shownOvers()).toEqual(['Over 8', 'Over 7']);
  });

  it('fetches earlier overs the page did not load', async () => {
    const all = overs(0, 6);
    const fetch = mockFetch({ 'GET /api/matches/demo/balls': () => [200, { balls: all }] });
    render(<RecentOvers match={summary()} balls={all.slice(24)} />); // overs 5 and 6 only
    expect(shownOvers()).toEqual(['Over 6', 'Over 5']);

    await userEvent.click(screen.getByRole('button', { name: 'View more' }));
    expect(await screen.findByRole('list', { name: 'Over 1' })).toBeInTheDocument();
    expect(shownOvers()).toEqual(['Over 6', 'Over 5', 'Over 4', 'Over 3', 'Over 2', 'Over 1']);
    expect(fetch.mock.calls[0][0]).toMatch(/\/api\/matches\/demo\/balls\?since=0$/);
    expect(screen.queryByRole('button', { name: 'View more' })).toBeNull();
  });

  it('stops offering more when the server has nothing older', async () => {
    mockFetch({ 'GET /api/matches/demo/balls': () => [200, { balls: [] }] });
    render(<RecentOvers match={summary()} balls={overs(4, 2, 25)} />);
    await userEvent.click(screen.getByRole('button', { name: 'View more' }));
    await screen.findByRole('button', { name: 'Show less' });
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'View more' })).toBeNull());
    expect(shownOvers()).toEqual(['Over 6', 'Over 5']);
  });

  it('notes the break after the last ball of the current over', () => {
    const { rerender } = render(<RecentOvers match={summary()} balls={overs(0, 1).slice(0, 5)} />);
    expect(screen.queryByTestId('over-break')).toBeNull();
    rerender(<RecentOvers match={summary()} balls={overs(0, 1)} />);
    expect(within(screen.getByTestId('over-break')).getByText(/End of over 1/)).toBeInTheDocument();
  });

  it('waits for the first ball', () => {
    render(<RecentOvers match={summary()} balls={[]} />);
    expect(screen.getByText('Waiting for the first ball…')).toBeInTheDocument();
  });
});
