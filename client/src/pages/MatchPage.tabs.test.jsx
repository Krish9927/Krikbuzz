import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MatchPage } from './MatchPage.jsx';
import { STORAGE_KEY } from '../auth/AuthContext.jsx';
import { renderAt } from '../test/renderApp.jsx';
import { mockFetch, sentBody } from '../test/fetchMock.js';
import { MockWebSocket } from '../test/MockWebSocket.js';
import { delivery, summary } from '../test/cricket.js';

const summaryMatch = () => summary({ cycle: 2 });

const fan = { id: 'u1', name: 'Fan', email: 'fan@example.com', role: 'fan' };
const admin = { id: 'a1', name: 'Admin', email: 'admin@example.com', role: 'admin' };
const chatMsg = (id, text, userId = 'u2') => ({
  id,
  matchId: 'demo',
  userId,
  name: 'Other',
  text,
  createdAt: `2026-12-22T10:00:0${id}.000Z`,
});
const board = [
  { rank: 1, userId: 'u2', name: 'Other', points: 10, exact: 1, predictions: 1 },
  { rank: 2, userId: 'u1', name: 'Fan', points: 3, exact: 0, predictions: 1 },
];

/** Logs in as `user` (or stays a guest), opens the match and plays hello + live. */
async function openMatch({ user = fan, routes = {}, history = [] } = {}) {
  if (user) localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: 'jwt', user }));
  const match = summary({ lastSeq: history.at(-1)?.seq ?? 0 });
  const fetch = mockFetch({
    'GET /api/me': () => [200, { user }],
    'GET /api/matches': () => [200, { matches: [match] }],
    'GET /api/matches/demo/leaderboard': () => [200, { leaderboard: [] }],
    'GET /api/matches/demo/chat': () => [200, { messages: [] }],
    'GET /api/matches/demo/summaries': () => [200, { summaries: [] }],
    ...routes,
  });
  renderAt('/matches/demo', <MatchPage />, '/matches/:id');
  await vi.waitFor(() => expect(MockWebSocket.last).toBeDefined());
  const ws = MockWebSocket.last;
  ws.serverSend({ type: 'hello', matchId: 'demo', match });
  for (const b of history) ws.serverSend({ type: 'ball', ball: b, replay: true });
  ws.serverSend({ type: 'live', lastSeq: match.lastSeq });
  return { ws, fetch };
}

const openTab = (name) => userEvent.click(screen.getByRole('tab', { name }));
const panel = (name) => screen.getByRole('tabpanel', { name });

beforeEach(() => {
  localStorage.clear();
  MockWebSocket.reset();
  vi.stubGlobal('WebSocket', MockWebSocket);
});
afterEach(() => vi.unstubAllGlobals());

describe('MatchPage tabs', () => {
  it('has Commentary, Conditions, Squad, Predict, Board, Chat and Ask tabs, Commentary first', async () => {
    await openMatch();
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Commentary',
      'Conditions',
      'Squad',
      'Predict',
      'Board',
      'Chat',
      'Ask',
    ]);
    expect(screen.getByRole('tab', { name: 'Commentary' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(within(panel('Commentary')).getByText('Ball by ball')).toBeInTheDocument();
  });

  it('chat: loads history after going live and appends realtime messages once', async () => {
    const { ws } = await openMatch({
      routes: { 'GET /api/matches/demo/chat': () => [200, { messages: [chatMsg(1, 'First!')] }] },
    });
    await openTab('Chat');
    expect(await within(panel('Chat')).findByText('First!')).toBeInTheDocument();

    ws.serverSend({ type: 'chat', message: chatMsg(2, 'What a shot') });
    ws.serverSend({ type: 'chat', message: chatMsg(2, 'What a shot') }); // repeated: shown once
    expect(within(panel('Chat')).getAllByText('What a shot')).toHaveLength(1);
  });

  it('chat: my sent message appears once even when the socket echoes it', async () => {
    const mine = chatMsg(3, 'Come on!', 'u1');
    const { ws, fetch } = await openMatch({
      routes: { 'POST /api/matches/demo/chat': () => [201, { message: mine }] },
    });
    await openTab('Chat');
    await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), 'Come on!{Enter}');
    expect(await within(panel('Chat')).findByText('Come on!')).toBeInTheDocument();
    expect(sentBody(fetch, '/chat', 1)).toEqual({ text: 'Come on!' }); // 0 is the history GET
    ws.serverSend({ type: 'chat', message: mine });
    expect(within(panel('Chat')).getAllByText('Come on!')).toHaveLength(1);
  });

  it('board: loads, then follows leaderboard events, highlighting me', async () => {
    const { ws } = await openMatch();
    await openTab('Board');
    expect(await within(panel('Board')).findByText('No scores yet')).toBeInTheDocument();

    ws.serverSend({
      type: 'leaderboard',
      over: { cycle: 1, innings: 1, over: 0, overRuns: 4, actualBucket: '0-5' },
      leaderboard: board,
    });
    const me = within(panel('Board')).getByText('(you)').closest('tr');
    expect(me).toHaveAttribute('aria-current', 'true');
    expect(me).toHaveTextContent('Fan');
  });

  it('predict: picks the next over, then shows a result toast when it is scored', async () => {
    const { ws, fetch } = await openMatch({
      history: [delivery(1, { over: 0, ball: 1 })],
      routes: { 'POST /api/matches/demo/predictions': () => [201, { prediction: {} }] },
    });
    await openTab('Predict');
    expect(screen.getByRole('heading', { name: 'Over 2 · innings 1' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '6-10 runs' }));
    expect(sentBody(fetch, '/predictions')).toEqual({ innings: 1, over: 1, bucket: '6-10' });
    expect(await screen.findByText('Locked in: 6-10 runs for over 2.')).toBeInTheDocument();

    // Over 2 starts: the card moves on to over 3 and my pick shows as in progress. (seq 2: seqs
    // have no holes within a cycle, and the client would reconnect to refill one.)
    ws.serverSend({ type: 'ball', ball: delivery(2, { over: 1, ball: 1 }) });
    expect(screen.getByRole('heading', { name: 'Predictions closed' })).toBeInTheDocument(); // maxOvers 2
    expect(screen.getByText(/Over 2 in progress: you picked 6-10/)).toBeInTheDocument();

    ws.serverSend({
      type: 'leaderboard',
      over: { cycle: 1, innings: 1, over: 1, overRuns: 12, actualBucket: '11+' },
      leaderboard: board,
    });
    expect(screen.getByTestId('result-toast')).toHaveTextContent(
      'Over 2: 12 runs (11+). You picked 6-10: +3 points.',
    );
  });

  it('predict: shows the locked state when the server answers 409', async () => {
    await openMatch({
      routes: {
        'POST /api/matches/demo/predictions': () => [
          409,
          { error: { code: 'LOCKED', message: 'Predictions for this over are closed' } },
        ],
      },
    });
    await openTab('Predict');
    await userEvent.click(screen.getByRole('button', { name: '0-5 runs' }));
    expect(await screen.findByTestId('predict-locked')).toHaveTextContent('Over 1 has started');
    expect(screen.queryByRole('button', { name: '0-5 runs' })).toBeNull();
  });

  it('shows no toast for an over I did not predict', async () => {
    const { ws } = await openMatch();
    ws.serverSend({
      type: 'leaderboard',
      over: { cycle: 1, innings: 1, over: 0, overRuns: 4, actualBucket: '0-5' },
      leaderboard: board,
    });
    expect(screen.queryByTestId('result-toast')).toBeNull();
  });
});

describe('Innings summaries', () => {
  const summary = (innings, cycle = 1) => ({
    id: `s${cycle}-${innings}`,
    matchId: 'demo',
    cycle,
    innings,
    battingTeam: 'Harbour Hawks',
    runs: 14,
    wickets: 1,
    overs: '1.0',
    highlights: ['First.', 'Second.', 'Third.'],
    source: 'template',
    createdAt: '2026-12-22T10:00:00.000Z',
  });

  it('loads stored summaries on live, adds broadcast ones, and keeps them until the next match has its own', async () => {
    const { ws } = await openMatch({
      routes: { 'GET /api/matches/demo/summaries': () => [200, { summaries: [summary(1)] }] },
    });
    expect(await screen.findByRole('region', { name: /Innings 1 summary/ })).toBeInTheDocument();

    ws.serverSend({ type: 'innings_summary', matchId: 'demo', summary: summary(2) });
    expect(screen.getByRole('region', { name: /Innings 2 summary/ })).toBeInTheDocument();
    ws.serverSend({ type: 'innings_summary', matchId: 'demo', summary: summary(2) }); // repeated
    expect(screen.getAllByRole('region', { name: /Innings 2 summary/ })).toHaveLength(1);

    // The next match starts at once, before the final summary has even been written.
    ws.serverSend({ type: 'cycle', match: { ...summaryMatch(), cycle: 2 } });
    expect(screen.getAllByRole('region', { name: /Last match: Innings . summary/ })).toHaveLength(
      2,
    );
    ws.serverSend({ type: 'innings_summary', matchId: 'demo', summary: summary(1, 2) });
    expect(screen.getAllByRole('region', { name: /summary/ })).toHaveLength(1);
    expect(screen.queryByRole('region', { name: /Last match/ })).toBeNull();
  });
});

describe('Previous matches and a new cycle', () => {
  const archive = (cycle, result) => ({
    matchId: 'demo',
    cycle,
    title: 'Harbour Hawks vs Desert Falcons',
    teams: ['Harbour Hawks', 'Desert Falcons'],
    status: 'completed',
    result,
    endedAt: '2026-12-22T10:00:00.000Z',
    innings: [{ innings: 1, battingTeam: 'Harbour Hawks', runs: 150, wickets: 4, overs: '20.0' }],
    topScorer: null,
    topWicketTaker: null,
    summaries: [],
    leaderboard: [],
    counts: { balls: 240, predictions: 0, chats: 0, summaries: 2 },
    purgedAt: null,
  });

  it('loads previous matches on live and adds a newly archived one', async () => {
    const { ws } = await openMatch({
      routes: {
        'GET /api/matches/demo/archives': () => [200, { archives: [archive(1, 'Hawks won')] }],
      },
    });
    const section = await screen.findByRole('region', { name: 'Previous matches' });
    expect(within(section).getAllByRole('listitem')).toHaveLength(1);

    ws.serverSend({ type: 'archive', archive: archive(2, 'Falcons won') });
    const items = within(section).getAllByRole('listitem');
    expect(items.map((li) => li.querySelector('.previous-result').textContent)).toEqual([
      'Falcons won',
      'Hawks won',
    ]);
  });

  it('starts the leaderboard from zero when the match restarts', async () => {
    const { ws } = await openMatch({
      routes: { 'GET /api/matches/demo/leaderboard': () => [200, { leaderboard: board }] },
    });
    await openTab('Board');
    expect(await within(panel('Board')).findByText('Other')).toBeInTheDocument();
    ws.serverSend({ type: 'cycle', match: summaryMatch() });
    expect(await within(panel('Board')).findByText('No scores yet')).toBeInTheDocument();
  });
});

describe('Admin simulator control', () => {
  it('is hidden from fans and guests', async () => {
    await openMatch({ user: fan });
    expect(screen.queryByText('Simulator (admin)')).toBeNull();
  });

  it('is hidden from guests', async () => {
    await openMatch({ user: null });
    expect(screen.queryByText('Simulator (admin)')).toBeNull();
  });

  it('is shown to admins and drives the simulator', async () => {
    const { fetch } = await openMatch({
      user: admin,
      routes: {
        'POST /api/matches/demo/simulate': (body) => [
          200,
          {
            simulator: {
              matchId: 'demo',
              running: body.action !== 'stop',
              intervalMs: body.intervalMs ?? 2500,
            },
          },
        ],
      },
    });
    await userEvent.click(await screen.findByText('Simulator (admin)'));
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(
      await screen.findByText('Stopped, one ball every 2.5 s or when its video ends.'),
    ).toBeInTheDocument();
    expect(sentBody(fetch, '/simulate')).toEqual({ action: 'stop' });

    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Speed' }), '1000');
    expect(
      await screen.findByText('Running, one ball every 1 s or when its video ends.'),
    ).toBeInTheDocument();
    expect(sentBody(fetch, '/simulate', 1)).toEqual({ action: 'speed', intervalMs: 1000 });

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(confirm).toHaveBeenCalled();
    expect(fetch.mock.calls.filter(([url]) => url.endsWith('/simulate'))).toHaveLength(2);
    confirm.mockRestore();
  });
});

const player = (name, extra = {}) => ({
  name,
  order: 1,
  role: 'Batter',
  bat: 4,
  bowl: 0,
  intent: 3,
  bowlType: null,
  death: false,
  captain: false,
  viceCaptain: false,
  batting: null,
  bowling: null,
  onStrike: false,
  nonStriker: false,
  bowlingNow: false,
  ...extra,
});
const squadView = {
  matchId: 'demo',
  cycle: 1,
  lastSeq: 0,
  hasSkills: true,
  conditions: {
    weather: 'overcast',
    pitch: 'dry',
    weatherLabel: 'Overcast',
    weatherNote: 'Cloud cover helps fast and medium bowlers swing it.',
    pitchLabel: 'Dry and turning',
    pitchNote: 'Cracks open up and spinners get grip.',
    favours: ['fast', 'medium', 'spin'],
  },
  teams: [
    {
      team: 'Harbour Hawks',
      captain: 'Tejas Rook',
      viceCaptain: 'Varun Keel',
      players: [
        player('Tejas Rook', {
          captain: true,
          bat: 5,
          onStrike: true,
          batting: {
            runs: 31,
            balls: 22,
            fours: 3,
            sixes: 1,
            out: false,
            settled: 'set',
            hot: false,
          },
        }),
        player('Varun Keel', { viceCaptain: true, role: 'All-rounder', bowl: 4, bowlType: 'spin' }),
      ],
    },
    {
      team: 'Desert Falcons',
      captain: 'Dev Marlow',
      viceCaptain: 'Kunal Drift',
      players: [
        player('Lakshay Torr', {
          role: 'Bowler',
          bat: 1,
          bowl: 5,
          bowlType: 'fast',
          death: true,
          bowlingNow: true,
          bowling: { balls: 9, runs: 7, wickets: 2, spell: 'on a roll' },
        }),
      ],
    },
  ],
  matchup: {
    over: 18,
    phase: 'death',
    batter: { name: 'Tejas Rook', settled: 'set', hot: false },
    bowler: { name: 'Lakshay Torr', bowlType: 'fast', spell: 'on a roll' },
    factors: [
      { label: 'Death overs: everyone swings', side: 'bat' },
      { label: 'Set batter at the death: hits more runs', side: 'bat' },
      { label: 'Death-overs specialist: yorkers', side: 'bowl' },
    ],
    chances: { boundary: 21.4, wicket: 5.1, dot: 25 },
  },
};

describe('MatchPage squad and conditions tabs', () => {
  it('loads the squad only when its tab opens and shows stars, C and VC, and live figures', async () => {
    const squad = vi.fn(() => [200, squadView]);
    await openMatch({ routes: { 'GET /api/matches/demo/squad': squad } });
    expect(squad).not.toHaveBeenCalled();

    await openTab('Squad');
    const p = panel('Squad');
    expect(await within(p).findByText('Tejas Rook')).toBeInTheDocument();
    expect(within(p).getByTitle('Captain')).toHaveTextContent('C');
    expect(within(p).getByTitle('Vice-captain')).toHaveTextContent('VC');
    expect(within(p).getByRole('img', { name: 'Batting: 5 out of 5' })).toBeInTheDocument();
    expect(within(p).getByText('31* (22) · 3×4 1×6')).toBeInTheDocument();
    expect(within(p).getByText('On strike')).toBeInTheDocument();
    expect(within(p).getByText('Set')).toBeInTheDocument();

    await userEvent.click(within(p).getByRole('button', { name: 'Desert Falcons' }));
    expect(within(p).getByText('Lakshay Torr')).toBeInTheDocument();
    expect(within(p).getByText(/Fast · Death specialist/)).toBeInTheDocument();
    expect(within(p).getByText('2/7 (1.3 ov)')).toBeInTheDocument();
    expect(within(p).getByText('On a roll')).toBeInTheDocument();
  });

  it('shows weather, pitch, the matchup chances and the reasons behind them', async () => {
    await openMatch({ routes: { 'GET /api/matches/demo/squad': () => [200, squadView] } });
    await openTab('Conditions');
    const p = panel('Conditions');
    expect(await within(p).findByText('Overcast')).toBeInTheDocument();
    expect(within(p).getByText('Dry and turning')).toBeInTheDocument();
    expect(within(p).getByText('Fast bowlers, Medium pacers, Spinners')).toBeInTheDocument();
    expect(within(p).getByText('Over 18 · Death overs')).toBeInTheDocument();
    expect(within(p).getByText('21.4%')).toBeInTheDocument();
    expect(within(p).getByText('Set batter at the death: hits more runs')).toBeInTheDocument();
  });

  it('offers a retry when the squad cannot load', async () => {
    let fail = true;
    await openMatch({
      routes: {
        'GET /api/matches/demo/squad': () =>
          fail ? [500, { error: { code: 'INTERNAL', message: 'Boom' } }] : [200, squadView],
      },
    });
    await openTab('Squad');
    expect(await within(panel('Squad')).findByRole('alert')).toHaveTextContent('Boom');
    fail = false;
    await userEvent.click(within(panel('Squad')).getByRole('button', { name: 'Retry' }));
    expect(await within(panel('Squad')).findByText('Tejas Rook')).toBeInTheDocument();
  });
});

describe('MatchPage prediction markets and awards', () => {
  it('predicts a market, then shows the points of every pick when the over ends', async () => {
    const { ws, fetch } = await openMatch({
      history: [delivery(1, { over: 0, ball: 1 })],
      routes: { 'POST /api/matches/demo/predictions': () => [201, { prediction: {} }] },
    });
    await openTab('Predict');
    await userEvent.click(screen.getByRole('button', { name: '11+ runs' }));
    await userEvent.click(screen.getByRole('button', { name: 'Wicket: Yes, 5 points' }));
    expect(sentBody(fetch, '/predictions', 1)).toEqual({
      innings: 1,
      over: 1,
      picks: { wicket: 'yes' },
    });
    expect(await screen.findByRole('button', { name: 'Wicket: Yes, 5 points' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    ws.serverSend({ type: 'ball', ball: delivery(2, { over: 1, ball: 1 }) });
    ws.serverSend({
      type: 'leaderboard',
      over: {
        cycle: 1,
        innings: 1,
        over: 1,
        overRuns: 12,
        actualBucket: '11+',
        results: {
          wicket: 'yes',
          sixes: '1',
          fours: '0',
          singles: '2-3',
          doubles: '0',
          extras: '0',
        },
      },
      leaderboard: board,
    });
    expect(screen.getByTestId('result-toast')).toHaveTextContent(
      'You scored +15 points (wicket +5, runs +10).',
    );
  });

  it('shows the top three of the last match with their badges and comments', async () => {
    const award = (rank, name, badge, emoji, label, points, comment) => ({
      matchId: 'demo',
      cycle: 1,
      rank,
      userId: `u${rank}`,
      name,
      badge,
      badgeLabel: label,
      emoji,
      specialty: null,
      points,
      correct: 3,
      comment,
      holds: { type: badge, label, emoji, count: 2, total: 2 },
    });
    const awards = [
      award(
        1,
        'Asha',
        'master',
        '👑',
        'Master',
        40,
        'Prediction Master: read the match like a captain.',
      ),
      award(2, 'Bilal', 'pro', '🥈', 'Pro', 25, 'Pro call-maker.'),
      award(3, 'Chen', 'specialist', '🎯', 'Specialist', 12, 'Wicket specialist.'),
    ];
    const { ws } = await openMatch({
      routes: { 'GET /api/matches/demo/awards': () => [200, { cycle: null, awards: [] }] },
    });
    expect(screen.queryByRole('heading', { name: /Top predictors/ })).toBeNull();
    ws.serverSend({ type: 'awards', cycle: 1, awards });
    const card = screen.getByRole('heading', { name: /Top predictors/ }).closest('section');
    const items = within(card).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent('Asha');
    expect(items[0]).toHaveTextContent('Master');
    expect(items[0]).toHaveTextContent('Prediction Master: read the match like a captain.');
    expect(within(items[0]).getByTitle('Master badge, won 2 times')).toBeInTheDocument();
    expect(items[2]).toHaveTextContent('Wicket specialist.');
  });

  it('shows badges next to names on the board and in chat', async () => {
    const badge = { type: 'pro', label: 'Pro', emoji: '🥈', count: 3, total: 4 };
    await openMatch({
      routes: {
        'GET /api/matches/demo/leaderboard': () => [
          200,
          { leaderboard: [{ ...board[0], badge }, board[1]] },
        ],
        'GET /api/matches/demo/chat': () => [200, { messages: [{ ...chatMsg(1, 'Hi'), badge }] }],
      },
    });
    await openTab('Board');
    expect(
      await within(panel('Board')).findByTitle('Pro badge, won 3 times (4 badges in all)'),
    ).toHaveTextContent('Pro ×3');
    await openTab('Chat');
    expect(await within(panel('Chat')).findByTitle(/Pro badge/)).toBeInTheDocument();
  });
});
