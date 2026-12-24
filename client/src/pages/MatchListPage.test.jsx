import { describe, it, expect } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MatchListPage } from './MatchListPage.jsx';
import { renderAt } from '../test/renderApp.jsx';
import { mockFetch } from '../test/fetchMock.js';

const live = {
  id: 'demo',
  title: 'Harbour Hawks vs Desert Falcons',
  teams: ['Harbour Hawks', 'Desert Falcons'],
  kits: { 'Harbour Hawks': 'red', 'Desert Falcons': 'yellow' },
  tossOpen: false,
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
  innings: [
    { battingTeam: 'Harbour Hawks', runs: 150, wickets: 6, overs: '20.0' },
    { battingTeam: 'Desert Falcons', runs: 50, wickets: 2, overs: '5.4' },
  ],
};
const done = {
  id: 'old',
  title: 'Old Match',
  teams: ['A', 'B'],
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
    expect(link).toHaveTextContent('150/6'); // the first innings stays on the board
    expect(link).toHaveTextContent('(5.4 ov)');
    expect(link).toHaveTextContent('Target 151 · need 101');

    const old = screen.getByRole('link', { name: /Old Match/ });
    expect(within(old).queryByText('LIVE')).not.toBeInTheDocument();
    expect(old).toHaveTextContent('A won by 5 runs');
  });

  it('says who still has to bat, and when the toss is open', async () => {
    const first = {
      ...live,
      innings: live.innings.slice(0, 1),
      score: { ...live.innings[0], innings: 1, target: null },
    };
    const toss = { ...first, id: 'toss', title: 'Toss Match', tossOpen: true };
    mockFetch({ 'GET /api/matches': () => [200, { matches: [first, toss] }] });
    renderAt('/matches', <MatchListPage />);
    const link = await screen.findByRole('link', { name: /Harbour Hawks vs Desert Falcons/ });
    expect(link).toHaveTextContent('Yet to bat');
    expect(link).toHaveTextContent('1st innings');
    const open = screen.getByRole('link', { name: /Toss Match/ });
    expect(open).toHaveTextContent('Toss time');
    expect(open).not.toHaveTextContent('150/6');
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
