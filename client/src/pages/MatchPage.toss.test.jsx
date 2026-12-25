import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { MatchPage } from './MatchPage.jsx';
import { STORAGE_KEY } from '../auth/AuthContext.jsx';
import { renderAt } from '../test/renderApp.jsx';
import { mockFetch, sentBody } from '../test/fetchMock.js';
import { MockWebSocket } from '../test/MockWebSocket.js';
import { summary } from '../test/cricket.js';

const HAWKS = 'Harbour Hawks';
const FALCONS = 'Desert Falcons';
const kits = { [HAWKS]: 'yellow', [FALCONS]: 'red' };
const open = summary({ kits, toss: { status: 'open', remainingMs: 15_000 } });

async function openMatch(user) {
  if (user) localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'jwt', user }));
  const fetch = mockFetch({
    'GET /api/matches': () => [200, { matches: [open] }],
    'POST /api/matches/demo/toss': () => [200, { prediction: {} }],
  });
  renderAt('/matches/demo', <MatchPage />, '/matches/:id');
  await vi.waitFor(() => expect(MockWebSocket.last).toBeDefined());
  const ws = MockWebSocket.last;
  ws.serverSend({ type: 'hello', matchId: 'demo', match: open });
  ws.serverSend({ type: 'live', lastSeq: 0 });
  return { fetch, ws };
}
const side = (name) => screen.getByRole('button', { name });

beforeEach(() => {
  MockWebSocket.reset();
  vi.stubGlobal('WebSocket', MockWebSocket);
});
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('calls the toss, switches the call, and hears the result after the video', async () => {
  const { fetch, ws } = await openMatch({ id: 'u1', name: 'Asha', role: 'fan' });
  expect(screen.getByTestId('toss-time')).toHaveTextContent('15s');
  expect(screen.queryByTestId('score')).not.toBeInTheDocument();

  fireEvent.click(side(HAWKS));
  await waitFor(() => expect(side(HAWKS)).toHaveAttribute('aria-pressed', 'true'));
  fireEvent.click(side(FALCONS));
  await waitFor(() => expect(side(FALCONS)).toHaveAttribute('aria-pressed', 'true'));
  expect(side(HAWKS)).toHaveAttribute('aria-pressed', 'false');
  expect(sentBody(fetch, '/toss', 1)).toEqual({ team: FALCONS });

  ws.serverSend({
    type: 'toss',
    match: summary({ kits, toss: { status: 'done', winner: FALCONS, decision: 'field' } }),
    scenes: [{ type: 'toss', kit: 'red', ms: 5000 }],
  });
  expect(screen.getByTestId('clip')).toHaveAttribute('src', '/clips/toss-red.mp4');
  expect(side(HAWKS)).toBeDisabled();
  expect(screen.queryByText(/won the toss/)).not.toBeInTheDocument();

  fireEvent.ended(screen.getByTestId('clip'));
  expect(screen.getByText(`${FALCONS} won the toss and chose to field.`)).toBeInTheDocument();
  expect(screen.getByTestId('result-toast')).toHaveTextContent(`You picked ${FALCONS}: +5 points`);
  expect(screen.getByTestId('score')).toHaveTextContent('0/0');

  ws.serverSend({
    type: 'cycle',
    match: summary({ kits, cycle: 2, toss: { status: 'open', remainingMs: 15_000 } }),
  });
  expect(side(FALCONS)).toHaveAttribute('aria-pressed', 'false'); // a new match, a new call
});

it('asks fans to log in before they call the toss', async () => {
  await openMatch(null);
  expect(side(HAWKS)).toBeDisabled();
  expect(screen.getByText(/to call the toss/)).toBeInTheDocument();
});

it('calls the next match’s toss during this one, and shows it over the play', async () => {
  const { fetch, ws } = await openMatch({ id: 'u1', name: 'Asha', role: 'fan' });
  const next = { cycle: 2, title: 'Next', teams: [HAWKS, FALCONS], kits };
  ws.serverSend({ type: 'hello', matchId: 'demo', match: summary({ kits, next }) });
  ws.serverSend({ type: 'live', lastSeq: 0 });
  fireEvent.click(screen.getByRole('tab', { name: 'Predict' }));
  expect(screen.getByRole('region', { name: /Next match/ })).toBeInTheDocument();
  fireEvent.click(side(FALCONS));
  await waitFor(() => expect(side(FALCONS)).toHaveAttribute('aria-pressed', 'true'));
  expect(sentBody(fetch, '/toss')).toEqual({ team: FALCONS });

  ws.serverSend({
    type: 'cycle',
    match: summary({
      kits,
      cycle: 2,
      toss: { status: 'done', winner: FALCONS, decision: 'bat' },
    }),
    overlay: { type: 'toss', kit: 'red', ms: 5000, text: `${FALCONS} won the toss` },
  });
  expect(screen.getByTestId('overlay')).toHaveTextContent(`${FALCONS} won the toss`);
  expect(screen.getByTestId('result-toast')).toHaveTextContent(`You picked ${FALCONS}: +5 points`);
  expect(screen.getByTestId('score')).toHaveTextContent('0/0'); // play is on behind it
  expect(screen.queryByRole('region', { name: /Next match/ })).not.toBeInTheDocument();
});
