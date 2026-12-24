import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { MatchPage } from './MatchPage.jsx';
import { renderAt } from '../test/renderApp.jsx';
import { mockFetch } from '../test/fetchMock.js';
import { MockWebSocket } from '../test/MockWebSocket.js';
import { delivery, summary } from '../test/cricket.js';

beforeEach(() => {
  MockWebSocket.reset();
  vi.stubGlobal('WebSocket', MockWebSocket);
});
afterEach(() => vi.unstubAllGlobals());

it('plays the ball, then shows its score; then the break with its timer', async () => {
  const match = summary({ lastSeq: 0 });
  mockFetch({ 'GET /api/matches': () => [200, { matches: [match] }] });
  renderAt('/matches/demo', <MatchPage />, '/matches/:id');
  await vi.waitFor(() => expect(MockWebSocket.last).toBeDefined());
  const ws = MockWebSocket.last;
  ws.serverSend({ type: 'hello', matchId: 'demo', match });
  ws.serverSend({ type: 'live', lastSeq: 0 });
  expect(
    screen.getByText(/this is not a live match/i, { selector: ':not([aria-hidden])' }),
  ).toBeInTheDocument();

  ws.serverSend({
    type: 'ball',
    ball: delivery(1, { runs: 4, after: { runs: 4, wickets: 0, overs: '0.1' } }),
    match,
    scenes: [
      { type: 'four', kit: 'yellow', ms: 4534 },
      { type: 'rain', ms: 10_000, loop: true },
    ],
  });
  expect(screen.getByTestId('clip')).toHaveAttribute('data-clip', 'four');
  expect(screen.getByTestId('clip')).toHaveAttribute('src', '/clips/yellow/four.mp4');
  expect(screen.getByTestId('score')).toHaveTextContent('0/0 (0.0 ov)');
  expect(screen.getByTestId('timer')).toHaveTextContent(/Next ball in1[45]s/);

  fireEvent.ended(screen.getByTestId('clip'));
  expect(screen.getByTestId('score')).toHaveTextContent('4/0 (0.1 ov)');
  expect(screen.getByTestId('clip')).toHaveAttribute('data-clip', 'rain');
  expect(screen.getByTestId('timer')).toHaveTextContent(/Rain delay10s/);
  expect(screen.getByTestId('clip').loop).toBe(true); // a 5 s video for a 10 s delay

  // The next over break has no video: the players wait while the board counts down.
  ws.serverSend({
    type: 'ball',
    ball: delivery(2),
    match,
    scenes: [
      { type: 'one', ms: 20 },
      { type: 'overbreak', ms: 60 },
    ],
  });
  ws.serverSend({ type: 'ball', ball: delivery(3), match, scenes: [] }); // 2 behind: catches up
  expect(screen.getByTestId('timer')).toHaveTextContent('Next ball');
});
