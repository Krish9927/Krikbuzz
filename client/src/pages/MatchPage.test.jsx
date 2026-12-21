import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MatchPage } from './MatchPage.jsx';
import { CaughtUpBanner, ScoreAnnouncer } from '../match/MatchCentre.jsx';
import { currentScore } from '../match/score.js';
import { renderAt } from '../test/renderApp.jsx';
import { mockFetch } from '../test/fetchMock.js';
import { MockWebSocket } from '../test/MockWebSocket.js';
import { delivery, summary } from '../test/cricket.js';

const score = () => screen.getByTestId('score').textContent;
const feedSeqs = () =>
  screen.getAllByRole('listitem').flatMap((li) => (li.dataset.seq ? [Number(li.dataset.seq)] : []));
const feedItem = (seq) => document.querySelector(`.feed-item[data-seq="${seq}"]`);

/** Opens /matches/demo and plays the server's hello + live with the given history. */
async function openMatch(history = [], match = summary({ lastSeq: history.at(-1)?.seq ?? 0 })) {
  mockFetch({ 'GET /api/matches': () => [200, { matches: [match] }] });
  renderAt('/matches/demo', <MatchPage />, '/matches/:id');
  await vi.waitFor(() => expect(MockWebSocket.last).toBeDefined());
  const ws = MockWebSocket.last;
  ws.serverSend({ type: 'hello', matchId: 'demo', match });
  for (const b of history) ws.serverSend({ type: 'ball', ball: b, replay: true });
  ws.serverSend({ type: 'live', lastSeq: match.lastSeq });
  return ws;
}

beforeEach(() => {
  MockWebSocket.reset();
  vi.stubGlobal('WebSocket', MockWebSocket);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('MatchPage (match centre)', () => {
  it('asks for the last 60 balls and shows the match once connected', async () => {
    const ws = await openMatch([], summary({ lastSeq: 100 }));
    expect(ws.params).toMatchObject({ matchId: 'demo', since: '40' });
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Harbour Hawks vs Desert Falcons',
    );
    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(score()).toBe('0/0 (0.0 ov)');
  });

  it("updates the score from each new ball's scoreAfter", async () => {
    const ws = await openMatch([delivery(1, { after: { runs: 1, wickets: 0, overs: '0.1' } })]);
    expect(score()).toBe('1/0 (0.1 ov)');

    ws.serverSend({
      type: 'ball',
      ball: delivery(2, {
        runs: 4,
        batter: 'C. Opener',
        bowler: 'D. Quick',
        after: { runs: 5, wickets: 0, overs: '0.2' },
      }),
    });
    expect(score()).toBe('5/0 (0.2 ov)');
    expect(screen.getByTestId('run-rate')).toHaveTextContent('15.00');
    expect(screen.getByTestId('striker')).toHaveTextContent('C. Opener');
    expect(screen.getByTestId('bowler')).toHaveTextContent('D. Quick');

    ws.serverSend({
      type: 'ball',
      ball: delivery(3, { wicket: true, runs: 0, after: { runs: 5, wickets: 1, overs: '0.3' } }),
    });
    expect(score()).toBe('5/1 (0.3 ov)');
  });

  it('attaches commentary to the ball with the matching seq', async () => {
    const ws = await openMatch([delivery(1), delivery(2), delivery(3)]);
    expect(within(feedItem(2)).getByText('B. Bowler to A. Striker, 1 run.')).toBeInTheDocument();

    ws.serverSend({
      type: 'commentary',
      matchId: 'demo',
      seq: 2,
      commentary: { text: 'Worked off the pads for one.', source: 'llm' },
    });
    expect(within(feedItem(2)).getByText('Worked off the pads for one.')).toBeInTheDocument();
    expect(within(feedItem(1)).queryByText('Worked off the pads for one.')).toBeNull();
    expect(within(feedItem(3)).queryByText('Worked off the pads for one.')).toBeNull();
    expect(within(feedItem(3)).getByText('B. Bowler to A. Striker, 1 run.')).toBeInTheDocument();
  });

  it('ignores an out-of-order duplicate ball', async () => {
    const ws = await openMatch([
      delivery(1, { after: { runs: 1, wickets: 0, overs: '0.1' } }),
      delivery(2, { after: { runs: 2, wickets: 0, overs: '0.2' } }),
    ]);
    ws.serverSend({
      type: 'ball',
      ball: delivery(3, { runs: 6, after: { runs: 8, wickets: 0, overs: '0.3' } }),
    });
    // seq 2 again, arriving late: must not roll the score back or repeat in the feed.
    ws.serverSend({
      type: 'ball',
      ball: delivery(2, { after: { runs: 2, wickets: 0, overs: '0.2' } }),
    });
    expect(score()).toBe('8/0 (0.3 ov)');
    expect(feedSeqs()).toEqual([3, 2, 1]); // newest first, no duplicate
  });

  it('shows this over as chips, with wides as Wd', async () => {
    await openMatch([
      delivery(1, { over: 0, ball: 6 }),
      delivery(2, { over: 1, ball: 1, runs: 4 }),
      delivery(3, { over: 1, ball: 1, extra: 'wide', runs: 1 }),
      delivery(4, { over: 1, ball: 2, runs: 0 }),
    ]);
    const over = screen.getByRole('list', { name: 'Over 2' });
    const chips = within(over).getAllByRole('listitem');
    expect(chips.map((c) => c.querySelector('[aria-hidden]').textContent)).toEqual([
      '4',
      'Wd',
      '•',
    ]);
    expect(within(over).getByText('Wide')).toBeInTheDocument(); // screen-reader label
  });

  it('shows Reconnecting, then a caught-up banner with the missed balls', async () => {
    const ws = await openMatch([delivery(1)]);
    ws.serverClose(1006);
    expect(screen.getByText('Reconnecting…')).toBeInTheDocument();

    await vi.waitFor(() => expect(MockWebSocket.instances).toHaveLength(2), { timeout: 3000 });
    const again = MockWebSocket.last;
    expect(again.params.since).toBe('1');
    again.serverSend({ type: 'hello', matchId: 'demo', match: summary({ lastSeq: 3 }) });
    again.serverSend({ type: 'ball', ball: delivery(2), replay: true });
    again.serverSend({ type: 'ball', ball: delivery(3), replay: true });
    again.serverSend({ type: 'live', lastSeq: 3 });

    expect(screen.getByText('Live')).toBeInTheDocument();
    expect(screen.getByText(/caught up on 2 missed balls/i)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/caught up on/i)).toBeNull();
    expect(ws.closedByClient).toBe(false);
  });

  it('shows an error with retry for an unknown match', async () => {
    mockFetch({ 'GET /api/matches': () => [200, { matches: [summary({ id: 'other' })] }] });
    renderAt('/matches/demo', <MatchPage />, '/matches/:id');
    expect(await screen.findByRole('alert')).toHaveTextContent('This match does not exist.');
    expect(MockWebSocket.instances).toHaveLength(0);
  });
});

describe('ScoreAnnouncer', () => {
  it('announces score changes politely, at most once per 10 seconds', () => {
    vi.useFakeTimers();
    const at = (runs) =>
      currentScore(summary(), [
        delivery(runs, { after: { runs, wickets: 0, overs: `0.${runs}` } }),
      ]);
    const { rerender } = render(<ScoreAnnouncer score={at(1)} />);
    const region = screen.getByTestId('announcer');
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveTextContent('Harbour Hawks 1 for 0 after 0.1 overs.');

    rerender(<ScoreAnnouncer score={at(2)} />);
    act(() => vi.advanceTimersByTime(0));
    expect(region).toHaveTextContent('2 for 0'); // first change goes straight through

    rerender(<ScoreAnnouncer score={at(3)} />);
    rerender(<ScoreAnnouncer score={at(4)} />);
    act(() => vi.advanceTimersByTime(9000));
    expect(region).toHaveTextContent('2 for 0'); // held inside the window

    act(() => vi.advanceTimersByTime(1000));
    expect(region).toHaveTextContent('4 for 0 after 0.4 overs.'); // latest, 3 skipped
  });
});

describe('CaughtUpBanner', () => {
  it('hides itself after a few seconds', () => {
    vi.useFakeTimers();
    render(<CaughtUpBanner caughtUp={{ count: 1, at: 1 }} />);
    expect(screen.getByRole('status')).toHaveTextContent('caught up on 1 missed ball.');
    act(() => vi.advanceTimersByTime(8000));
    expect(screen.queryByRole('status')).toBeNull();
  });
});
