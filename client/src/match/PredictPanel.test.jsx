import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PredictPanel, ResultToast } from './PredictPanel.jsx';
import { renderRouted } from '../test/renderRouted.jsx';
import { ApiError } from '../api/client.js';

const fan = { id: 'u1', name: 'Fan', role: 'fan' };
const next = { cycle: 1, innings: 1, over: 3 };
const props = (extra) => ({
  next,
  inProgress: null,
  picks: {},
  onPredict: vi.fn(),
  user: fan,
  ...extra,
});

afterEach(() => vi.useRealTimers());

describe('PredictPanel', () => {
  it('shows the next-over card with three bucket buttons', () => {
    renderRouted(<PredictPanel {...props()} />);
    expect(screen.getByRole('heading', { name: 'Over 4 · innings 1' })).toBeInTheDocument();
    const group = screen.getByRole('group', { name: 'Runs in over 4' });
    expect(group.querySelectorAll('button')).toHaveLength(3);
    for (const b of ['0-5 runs', '6-10 runs', '11+ runs']) {
      expect(screen.getByRole('button', { name: b })).toBeEnabled();
    }
  });

  it('sends the pick for the next over and disables the buttons while sending', async () => {
    let finish;
    const onPredict = vi.fn(() => new Promise((r) => (finish = r)));
    renderRouted(<PredictPanel {...props({ onPredict })} />);
    await userEvent.click(screen.getByRole('button', { name: '6-10 runs' }));
    expect(onPredict).toHaveBeenCalledWith(next, '6-10');
    expect(screen.getByRole('button', { name: '0-5 runs' })).toBeDisabled();
    await act(async () => finish());
    expect(screen.getByRole('button', { name: '0-5 runs' })).toBeEnabled();
  });

  it('shows the saved pick', () => {
    renderRouted(
      <PredictPanel {...props({ picks: { '1:1:3': { bucket: '11+', status: 'saved' } } })} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Locked in: 11+ runs for over 4.');
    expect(screen.queryByRole('button', { name: /runs$/ })).toBeNull();
  });

  it('shows the locked state after the server says 409 (over started)', () => {
    renderRouted(
      <PredictPanel {...props({ picks: { '1:1:3': { bucket: null, status: 'locked' } } })} />,
    );
    expect(screen.getByTestId('predict-locked')).toHaveTextContent(
      'Over 4 has started, so predictions for it are closed.',
    );
    expect(screen.queryByRole('group')).toBeNull();
  });

  it('is locked when no over is left to predict', () => {
    renderRouted(<PredictPanel {...props({ next: null })} />);
    expect(screen.getByRole('heading', { name: 'Predictions closed' })).toBeInTheDocument();
    expect(screen.getByTestId('predict-locked')).toHaveTextContent('No over left to predict');
  });

  it('says when the over was already predicted', () => {
    renderRouted(
      <PredictPanel {...props({ picks: { '1:1:3': { bucket: null, status: 'duplicate' } } })} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('You already predicted over 4.');
  });

  it('shows other errors inline', async () => {
    const onPredict = vi
      .fn()
      .mockRejectedValue(
        new ApiError({ status: 0, code: 'NETWORK', message: "Can't reach the server." }),
      );
    renderRouted(<PredictPanel {...props({ onPredict })} />);
    await userEvent.click(screen.getByRole('button', { name: '0-5 runs' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Can't reach the server.");
  });

  it('shows the pick for the over in progress', () => {
    renderRouted(
      <PredictPanel
        {...props({
          inProgress: { cycle: 1, innings: 1, over: 2 },
          picks: { '1:1:2': { bucket: '0-5', status: 'saved' } },
        })}
      />,
    );
    expect(screen.getByText(/Over 3 in progress: you picked 0-5/)).toBeInTheDocument();
  });

  it('asks guests to log in', () => {
    renderRouted(<PredictPanel {...props({ user: null })} />);
    expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(screen.queryByRole('group')).toBeNull();
  });
});

describe('ResultToast', () => {
  const toast = { cycle: 1, innings: 1, over: 2, overRuns: 8, actualBucket: '6-10', at: 1 };

  it('shows the result and points of a scored over', () => {
    render(<ResultToast toast={{ ...toast, bucket: '6-10', points: 10 }} onDismiss={() => {}} />);
    expect(screen.getByTestId('result-toast')).toHaveTextContent(
      'Over 3: 8 runs (6-10). You picked 6-10: +10 points.',
    );
  });

  it('says "no points" for a miss, and hides itself', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(<ResultToast toast={{ ...toast, bucket: '0-5', points: 3 }} onDismiss={onDismiss} />);
    expect(screen.getByTestId('result-toast')).toHaveTextContent('+3 points');
    act(() => vi.advanceTimersByTime(8000));
    expect(onDismiss).toHaveBeenCalled();
  });

  it('renders nothing without a toast', () => {
    const { container } = render(<ResultToast toast={null} onDismiss={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('PredictPanel markets', () => {
  it('offers every market with its points and sends one pick at a time', async () => {
    const onPredict = vi.fn(async () => {});
    renderRouted(<PredictPanel {...props({ onPredict })} />);
    for (const name of ['Wicket', 'Sixes', 'Fours', 'Singles', 'Doubles', 'Extras']) {
      expect(screen.getByRole('group', { name: `${name} in over 4` })).toBeInTheDocument();
    }
    await userEvent.click(screen.getByRole('button', { name: 'Wicket: Yes, 5 points' }));
    expect(onPredict).toHaveBeenCalledWith(next, { market: 'wicket', option: 'yes' });
    expect(screen.getByRole('button', { name: 'Sixes: 2+, 25 points' })).toBeEnabled();
  });

  it('shows a market pick as chosen, keeps the others open, and notes a repeat', () => {
    const pick = {
      bucket: '6-10',
      markets: { wicket: 'no' },
      status: 'duplicate',
      duplicate: 'sixes',
    };
    renderRouted(<PredictPanel {...props({ picks: { '1:1:3': pick } })} />);
    expect(screen.getByRole('status')).toHaveTextContent('Locked in: 6-10 runs for over 4.');
    const no = screen.getByRole('button', { name: 'Wicket: No, 2 points' });
    expect(no).toHaveAttribute('aria-pressed', 'true');
    expect(no).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Wicket: Yes, 5 points' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Fours: 1, 4 points' })).toBeEnabled();
    expect(screen.getByText('Already picked for this over.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sixes: 1, 6 points' })).toBeDisabled();
  });

  it('lists every pick for the over in progress', () => {
    renderRouted(
      <PredictPanel
        {...props({
          inProgress: { cycle: 1, innings: 1, over: 2 },
          picks: { '1:1:2': { bucket: '0-5', markets: { wicket: 'yes', sixes: '1' } } },
        })}
      />,
    );
    expect(
      screen.getByText(/Over 3 in progress: you picked runs 0-5, wicket yes, sixes 1/),
    ).toBeInTheDocument();
  });

  it('shows the points of each pick in the result toast', () => {
    render(
      <ResultToast
        toast={{
          over: 2,
          overRuns: 14,
          actualBucket: '11+',
          bucket: '11+',
          markets: { wicket: 'yes', sixes: '2+' },
          breakdown: { wicket: 5, sixes: 0, runs: 10 },
          points: 15,
        }}
        onDismiss={() => {}}
      />,
    );
    expect(screen.getByTestId('result-toast')).toHaveTextContent(
      'Over 3: 14 runs (11+). You scored +15 points (wicket +5, sixes 0, runs +10).',
    );
  });
});
