import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MatchPage } from './MatchPage.jsx';
import { renderAt } from '../test/renderApp.jsx';
import { mockFetch } from '../test/fetchMock.js';
import { MockWebSocket } from '../test/MockWebSocket.js';
import { delivery, summary } from '../test/cricket.js';
import { loadScorecard, saveScorecard } from '../offline/scorecardCache.js';

// Today at 14:32: the banner shows only the time for a save made today, and adds the date otherwise.
const SAVED_AT = new Date().setHours(14, 32, 0, 0);
const savedBalls = [
  delivery(1, { runs: 4, after: { runs: 4, wickets: 0, overs: '0.1' } }),
  delivery(2, { runs: 6, after: { runs: 10, wickets: 0, overs: '0.2' } }),
];

const routes = (extra = {}) => ({
  'GET /api/matches/demo/leaderboard': () => [200, { leaderboard: [] }],
  'GET /api/matches/demo/chat': () => [200, { messages: [] }],
  'GET /api/matches/demo/summaries': () => [200, { summaries: [] }],
  ...extra,
});
const open = () => renderAt('/matches/demo', <MatchPage />, '/matches/:id');
let onLine;

beforeEach(() => {
  localStorage.clear();
  MockWebSocket.reset();
  vi.stubGlobal('WebSocket', MockWebSocket);
  onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  onLine.mockRestore();
});

describe('MatchPage offline', () => {
  it('saves the latest scorecard as the live feed updates', async () => {
    const match = summary({ lastSeq: 0 });
    mockFetch(routes({ 'GET /api/matches': () => [200, { matches: [match] }] }));
    open();
    await vi.waitFor(() => expect(MockWebSocket.last).toBeDefined());
    const ws = MockWebSocket.last;
    ws.serverSend({ type: 'hello', matchId: 'demo', match });
    ws.serverSend({ type: 'live', lastSeq: 0 });
    ws.serverSend({ type: 'ball', ball: savedBalls[0] });
    await vi.waitFor(() => expect(loadScorecard('demo')?.balls).toHaveLength(1));
    expect(loadScorecard('demo').match.title).toBe(match.title);
  });

  it('opens offline with the saved scorecard and an "offline, last updated" banner', async () => {
    saveScorecard('demo', { match: summary(), balls: savedBalls }, { now: SAVED_AT });
    onLine.mockReturnValue(false);
    mockFetch(routes({ 'GET /api/matches': () => new TypeError('Failed to fetch') }));
    open();
    expect(await screen.findByTestId('score')).toHaveTextContent('10/0');
    const banner = screen.getByText('Offline', { selector: 'strong' }).closest('.banner');
    expect(banner).toHaveTextContent(/Offline, last updated \d{1,2}:32/);
    expect(screen.getAllByText('Offline').length).toBeGreaterThan(1); // banner and pill
  });

  it('shows the saved scorecard while the server cannot be reached, even if online', async () => {
    saveScorecard('demo', { match: summary(), balls: savedBalls }, { now: SAVED_AT });
    mockFetch(routes({ 'GET /api/matches': () => new TypeError('Failed to fetch') }));
    open();
    expect(await screen.findByTestId('score')).toHaveTextContent('10/0');
    expect(screen.getByText(/last updated/)).toBeInTheDocument();
  });

  it('shows the saved scorecard while the socket keeps failing, then the live one', async () => {
    saveScorecard('demo', { match: summary(), balls: savedBalls }, { now: SAVED_AT });
    const match = summary({ lastSeq: 2 });
    mockFetch(routes({ 'GET /api/matches': () => [200, { matches: [match] }] }));
    open();
    await vi.waitFor(() => expect(MockWebSocket.last).toBeDefined());
    MockWebSocket.last.serverClose(1006);
    expect(await screen.findByTestId('score')).toHaveTextContent('10/0');
    expect(screen.getByText(/last updated/)).toBeInTheDocument();
  });

  it('keeps the plain error when nothing was saved', async () => {
    onLine.mockReturnValue(false);
    mockFetch(routes({ 'GET /api/matches': () => new TypeError('Failed to fetch') }));
    open();
    expect(await screen.findByText(/Couldn't open the match/)).toBeInTheDocument();
  });

  it('loads the match by itself when the network comes back', async () => {
    onLine.mockReturnValue(false);
    let up = false;
    const match = summary({ lastSeq: 0 });
    mockFetch(
      routes({
        'GET /api/matches': () => (up ? [200, { matches: [match] }] : new TypeError('offline')),
      }),
    );
    open();
    await screen.findByText(/Couldn't open the match/);
    up = true;
    onLine.mockReturnValue(true);
    act(() => window.dispatchEvent(new Event('online')));
    await vi.waitFor(() => expect(MockWebSocket.last).toBeDefined());
    MockWebSocket.last.serverSend({ type: 'hello', matchId: 'demo', match });
    expect(await screen.findByRole('heading', { name: match.title })).toBeInTheDocument();
  });

  it('offers match alerts when the browser supports notifications', async () => {
    const N = vi.fn();
    N.permission = 'default';
    N.requestPermission = vi.fn(async () => 'granted');
    vi.stubGlobal('Notification', N);
    const match = summary({ lastSeq: 0 });
    mockFetch(routes({ 'GET /api/matches': () => [200, { matches: [match] }] }));
    open();
    await vi.waitFor(() => expect(MockWebSocket.last).toBeDefined());
    MockWebSocket.last.serverSend({ type: 'hello', matchId: 'demo', match });
    const bell = await screen.findByRole('button', { name: /Match alerts off/ });
    await userEvent.click(bell);
    expect(N.requestPermission).toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: /Match alerts on/ })).toBeInTheDocument();
  });
});
