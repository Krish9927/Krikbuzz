import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LeaderboardPanel } from './LeaderboardPanel.jsx';

const rows = [
  { rank: 1, userId: 'a', name: 'Asha', points: 23, exact: 2, predictions: 3 },
  { rank: 2, userId: 'me', name: 'Me', points: 13, exact: 1, predictions: 3 },
  { rank: 2, userId: 'c', name: 'Chen', points: 13, exact: 1, predictions: 2 },
];

describe('LeaderboardPanel', () => {
  it('shows a skeleton while loading', () => {
    render(<LeaderboardPanel rows={null} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading leaderboard');
  });

  it('shows an error with retry', async () => {
    const onRetry = vi.fn();
    render(<LeaderboardPanel rows={null} error="Network down" onRetry={onRetry} />);
    expect(screen.getByRole('alert')).toHaveTextContent(
      "Couldn't load the leaderboard. Network down",
    );
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('shows an empty state', () => {
    render(<LeaderboardPanel rows={[]} />);
    expect(screen.getByText('No scores yet')).toBeInTheDocument();
  });

  it('lists ranks and points, highlighting my row', () => {
    render(<LeaderboardPanel rows={rows} userId="me" />);
    const body = screen.getAllByRole('rowgroup')[1];
    const trs = within(body).getAllByRole('row');
    expect(trs.map((r) => r.textContent)).toEqual(['1Asha232', '2Me (you)131', '2Chen131']);
    expect(trs[1]).toHaveAttribute('aria-current', 'true');
    expect(trs[1]).toHaveClass('board-me');
    expect(trs[0]).not.toHaveAttribute('aria-current');
  });
});
