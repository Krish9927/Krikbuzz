import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BallFeed } from './MatchCentre.jsx';
import { feedOvers } from './score.js';
import { delivery } from '../test/cricket.js';
import { mockFetch } from '../test/fetchMock.js';

/** `count` full overs from over `from`, seqs from `seq`. */
function overs(from, count, seq = 1) {
  const out = [];
  for (let o = from; o < from + count; o++) {
    for (let b = 1; b <= 6; b++) out.push(delivery(seq++, { over: o, ball: b }));
  }
  return out;
}
const titles = () => screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);

describe('feedOvers', () => {
  it('groups by over across innings, newest first inside and out', () => {
    const balls = [...overs(0, 1), delivery(7, { innings: 2, over: 0, ball: 1 })];
    const groups = feedOvers(balls);
    expect(groups.map((g) => g.key)).toEqual(['1:2:0', '1:1:0']);
    expect(groups[1].balls.map((b) => b.seq)).toEqual([6, 5, 4, 3, 2, 1]);
  });
});

describe('BallFeed', () => {
  it('shows the last two overs, more on "View more", and collapses on "Show less"', async () => {
    render(<BallFeed balls={overs(0, 5)} />);
    expect(titles()).toEqual(['Over 5 · innings 1', 'Over 4 · innings 1']);
    expect(document.querySelectorAll('.feed-item')).toHaveLength(12);

    await userEvent.click(screen.getByRole('button', { name: 'View more' }));
    expect(titles()).toHaveLength(4);
    await userEvent.click(screen.getByRole('button', { name: 'View more' }));
    expect(titles()).toHaveLength(5);
    expect(screen.queryByRole('button', { name: 'View more' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Show less' }));
    expect(titles()).toHaveLength(2);
  });

  it('fetches earlier commentary the page did not load', async () => {
    const all = overs(0, 4);
    const fetch = mockFetch({ 'GET /api/matches/demo/balls': () => [200, { balls: all }] });
    render(<BallFeed balls={all.slice(12)} matchId="demo" />); // overs 3 and 4
    expect(titles()).toEqual(['Over 4 · innings 1', 'Over 3 · innings 1']);
    await userEvent.click(screen.getByRole('button', { name: 'View more' }));
    expect(await screen.findByText('Over 1')).toBeInTheDocument();
    expect(titles()).toHaveLength(4);
    expect(fetch.mock.calls[0][0]).toMatch(/balls\?since=0$/);
  });

  it('stops offering more when the server has nothing older', async () => {
    mockFetch({ 'GET /api/matches/demo/balls': () => [200, { balls: [] }] });
    render(<BallFeed balls={overs(4, 2, 25)} matchId="demo" />);
    await userEvent.click(screen.getByRole('button', { name: 'View more' }));
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'View more' })).toBeNull());
  });
});
