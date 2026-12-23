import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { PreviousMatches } from './PreviousMatches.jsx';

const archive = (cycle, extra = {}) => ({
  matchId: 'demo',
  cycle,
  title: 'Harbour Hawks vs Desert Falcons',
  teams: ['Harbour Hawks', 'Desert Falcons'],
  status: 'completed',
  result: 'Harbour Hawks won by 12 runs',
  endedAt: new Date(2026, 11, 22, 14, 32).toISOString(),
  innings: [
    { innings: 1, battingTeam: 'Harbour Hawks', runs: 182, wickets: 6, overs: '20.0' },
    { innings: 2, battingTeam: 'Desert Falcons', runs: 170, wickets: 9, overs: '20.0' },
  ],
  topScorer: { name: 'Arin Vale', runs: 64, balls: 41 },
  topWicketTaker: { name: 'Dev Marlow', wickets: 3, runsConceded: 28 },
  summaries: [],
  leaderboard: [{ rank: 1, userId: 'u1', name: 'Fan', points: 40, exact: 3, predictions: 6 }],
  counts: { balls: 250, predictions: 12, chats: 30, summaries: 2 },
  purgedAt: null,
  ...extra,
});

describe('PreviousMatches', () => {
  it('lists finished matches with result, scores, stars and the predictions winner', () => {
    render(<PreviousMatches archives={[archive(3), archive(2, { result: 'Match tied' })]} />);
    const section = screen.getByRole('region', { name: 'Previous matches' });
    const items = within(section).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Harbour Hawks won by 12 runs');
    expect(items[0]).toHaveTextContent(
      'Harbour Hawks 182/6 (20.0 ov) · Desert Falcons 170/9 (20.0 ov)',
    );
    expect(items[0]).toHaveTextContent(
      'Top scorer Arin Vale 64 (41) · best bowling Dev Marlow 3/28',
    );
    expect(items[0]).toHaveTextContent(
      /Match 3 · ended .*32.* · predictions winner Fan \(40 pts\)/,
    );
    expect(items[1]).toHaveTextContent('Match tied');
  });

  it('says when a match was restarted before the end, and shows only the latest 2', () => {
    const many = [7, 6, 5, 4, 3, 2].map((c) => archive(c));
    many[0] = archive(7, {
      status: 'abandoned',
      result: null,
      topScorer: null,
      topWicketTaker: null,
    });
    render(<PreviousMatches archives={many} />);
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Restarted before the end');
  });

  it('renders nothing without archives', () => {
    const { container } = render(<PreviousMatches archives={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
