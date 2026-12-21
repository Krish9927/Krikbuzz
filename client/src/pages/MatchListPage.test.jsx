import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MatchListPage } from './MatchListPage.jsx';
import { renderAt } from '../test/renderApp.jsx';
import { mockFetch } from '../test/fetchMock.js';

const live = {
  id: 'demo',
  title: 'Harbour Hawks vs Desert Falcons',
  status: 'live',
  result: null,
  lastSeq: 40,
  score: {
    innings: 2,
    battingTeam: 'Desert Falcons',
    runs: 50,
    wickets: 2,
    overs: '5.4',
    target: 151,
  },
};
const done = {
  id: 'old',
  title: 'Old Match',
  status: 'completed',
  result: 'A won by 5 runs',
  lastSeq: 240,
  score: { innings: 2, battingTeam: 'B', runs: 120, wickets: 9, overs: '20.0', target: 126 },
};

describe('MatchListPage', () => {
  it('shows a skeleton, then cards with a LIVE badge, score and links', async () => {
    mockFetch({ 'GET /api/matches': () => [200, { matches: [live, done] }] });
    renderAt('/matches', <MatchListPage />);

    expect(screen.getByRole('status')).toHaveTextContent('Loading matches');

    const link = await screen.findByRole('link', { name: /Harbour Hawks vs Desert Falcons/ });
    expect(link).toHaveAttribute('href', '/matches/demo');
    expect(within(link).getByText('LIVE')).toBeInTheDocument();
    expect(link).toHaveTextContent('50/2');
    expect(link).toHaveTextContent('(5.4 ov)');
    expect(link).toHaveTextContent('Target 151 · need 101');

    const old = screen.getByRole('link', { name: /Old Match/ });
    expect(within(old).queryByText('LIVE')).not.toBeInTheDocument();
    expect(old).toHaveTextContent('A won by 5 runs');
  });

  it('shows an error with Retry, and Retry loads again', async () => {
    let calls = 0;
    mockFetch({
      'GET /api/matches': () =>
        ++calls === 1
          ? [500, { error: { code: 'INTERNAL', message: 'Something went wrong' } }]
          : [200, { matches: [live] }],
    });
    renderAt('/matches', <MatchListPage />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load matches. Something went wrong");
    await userEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('LIVE')).toBeInTheDocument();
  });

  it('shows an empty state', async () => {
    mockFetch({ 'GET /api/matches': () => [200, { matches: [] }] });
    renderAt('/matches', <MatchListPage />);
    expect(await screen.findByText('No matches right now')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
  });
});
