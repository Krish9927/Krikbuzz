import { describe, it, expect, vi } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMatchAlerts } from './useMatchAlerts.js';
import { MatchAlertSettings } from './MatchAlerts.jsx';
import { defaultPrefs, PREF_KEY } from './matchAlerts.js';
import { delivery, summary } from '../test/cricket.js';

function fakeWin({
  permission = 'default',
  answer = 'granted',
  hidden = true,
  focused = true,
} = {}) {
  const N = vi.fn(function (title, options) {
    this.title = title;
    this.options = options;
    this.close = vi.fn();
  });
  N.permission = permission;
  N.requestPermission = vi.fn(async () => {
    N.permission = answer;
    return answer;
  });
  return {
    Notification: N,
    navigator: {},
    document: { visibilityState: hidden ? 'hidden' : 'visible', hasFocus: () => focused },
    location: { href: 'https://krikbuzz.test/match/demo' },
  };
}

const ballMsg = (seq, o = {}) => ({ type: 'ball', ball: delivery(seq, o) });
const wicketMsg = ballMsg(4, {
  wicket: true,
  runs: 0,
  events: ['wicket'],
  after: { runs: 3, wickets: 1, overs: '0.4' },
});
const turnOn = (events = defaultPrefs().events) =>
  localStorage.setItem(PREF_KEY, JSON.stringify({ on: true, events }));

describe('useMatchAlerts', () => {
  it('asks permission on the first toggle, then notifies on a hidden-tab wicket', async () => {
    const win = fakeWin();
    const { result } = renderHook(() => useMatchAlerts({ win }));
    expect(result.current.prefs.on).toBe(false);
    await act(() => result.current.toggle());
    expect(win.Notification.requestPermission).toHaveBeenCalledTimes(1);
    expect(result.current.prefs.on).toBe(true);
    expect(JSON.parse(localStorage.getItem(PREF_KEY)).on).toBe(true);
    act(() => result.current.onMessage({ type: 'hello', match: summary() }));

    act(() => result.current.onMessage(ballMsg(5, { events: [] })));
    expect(win.Notification).not.toHaveBeenCalled();
    await act(async () => result.current.onMessage(wicketMsg));
    expect(win.Notification).toHaveBeenCalledTimes(1);
    expect(win.Notification.mock.instances[0].title).toBe('Wicket! Harbour Hawks 3/1 (0.4 ov)');
  });

  it('notifies when the window is visible but another app has focus (the old bug)', async () => {
    const win = fakeWin({ permission: 'granted', hidden: false, focused: false });
    turnOn();
    const { result } = renderHook(() => useMatchAlerts({ win }));
    await act(async () => result.current.onMessage(wicketMsg));
    expect(win.Notification).toHaveBeenCalledTimes(1);
  });

  it('stays quiet while the fan is watching the match', async () => {
    const win = fakeWin({ permission: 'granted', hidden: false, focused: true });
    turnOn();
    const { result } = renderHook(() => useMatchAlerts({ win }));
    act(() => result.current.onMessage({ type: 'hello', match: summary() }));
    await act(async () =>
      result.current.onMessage(
        ballMsg(9, { events: ['fifty', 'six'], batterScore: { runs: 54, balls: 30 } }),
      ),
    );
    expect(win.Notification).not.toHaveBeenCalled();
  });

  it('closes the alerts when the fan comes back to the match', async () => {
    const listeners = {};
    const inCentre = { close: vi.fn() }; // shown through the service worker
    const win = {
      ...fakeWin({ permission: 'granted' }),
      addEventListener: (type, fn) => (listeners[type] = fn),
      removeEventListener: () => {},
    };
    turnOn();
    const { result } = renderHook(() => useMatchAlerts({ win }));
    await act(async () => result.current.onMessage(wicketMsg));
    const [shown] = win.Notification.mock.instances;
    win.navigator.serviceWorker = {
      getRegistration: async () => ({ getNotifications: async () => [inCentre] }),
    };
    await act(async () => listeners.focus()); // still hidden
    expect(shown.close).not.toHaveBeenCalled();

    win.document.visibilityState = 'visible';
    await act(async () => listeners.focus());
    expect(shown.close).toHaveBeenCalled();
    expect(inCentre.close).toHaveBeenCalled();
  });

  it('only alerts for the events the fan picked', async () => {
    const win = fakeWin({ permission: 'granted' });
    turnOn();
    const { result } = renderHook(() => useMatchAlerts({ win }));
    act(() => result.current.setEvent('four', false));
    expect(JSON.parse(localStorage.getItem(PREF_KEY)).events.four).toBe(false);
    await act(async () => result.current.onMessage(ballMsg(6, { events: ['four'] })));
    expect(win.Notification).not.toHaveBeenCalled();
    await act(async () => result.current.onMessage(ballMsg(7, { events: ['six'] })));
    await act(async () => result.current.onMessage(ballMsg(8, { events: ['wicket', 'hattrick'] })));
    expect(win.Notification.mock.instances.map((n) => n.title)).toEqual([
      'SIX! A. Striker',
      expect.stringMatching(/^Wicket!/),
    ]);
  });

  it('sends nothing when notifications are refused, and can be turned off', async () => {
    const win = fakeWin({ answer: 'denied' });
    const { result } = renderHook(() => useMatchAlerts({ win }));
    await act(() => result.current.toggle());
    expect(result.current.permission).toBe('denied');
    expect(result.current.prefs.on).toBe(true);
    await act(async () => result.current.onMessage(wicketMsg));
    expect(win.Notification).not.toHaveBeenCalled();

    await act(() => result.current.toggle());
    expect(result.current.prefs.on).toBe(false);
    expect(JSON.parse(localStorage.getItem(PREF_KEY)).on).toBe(false);
  });
});

describe('MatchAlertSettings', () => {
  it('shows a pressed bell button and the event choices once on', async () => {
    const onToggle = vi.fn();
    const onEvent = vi.fn();
    const props = { permission: 'default', onToggle, onEvent };
    const { rerender } = render(<MatchAlertSettings {...props} prefs={defaultPrefs()} />);
    const button = screen.getByRole('button', { name: /Match alerts off/ });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByText('Choose alerts')).toBeNull();
    await userEvent.click(button);
    expect(onToggle).toHaveBeenCalled();

    rerender(
      <MatchAlertSettings
        {...props}
        permission="granted"
        prefs={{ ...defaultPrefs(), on: true }}
      />,
    );
    expect(screen.getByRole('button', { name: /Match alerts on/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(screen.getByText('Choose alerts'));
    const labels = screen.getAllByRole('checkbox').map((c) => c.closest('label').textContent);
    expect(labels.map((l) => l.replace(/^\S+\s/, ''))).toEqual([
      'Wickets',
      'Hat-tricks',
      'Hundreds',
      'Fifties',
      'Sixes',
      'Fours',
    ]);
    await userEvent.click(screen.getByRole('checkbox', { name: /Fours/ }));
    expect(onEvent).toHaveBeenCalledWith('four', false);
  });

  it('explains a block or an unsupported browser', () => {
    const prefs = { ...defaultPrefs(), on: true };
    const { rerender } = render(
      <MatchAlertSettings
        permission="denied"
        prefs={prefs}
        onToggle={() => {}}
        onEvent={() => {}}
      />,
    );
    expect(screen.getByText(/Notifications are blocked/)).toBeInTheDocument();
    rerender(
      <MatchAlertSettings
        permission="unsupported"
        prefs={prefs}
        onToggle={() => {}}
        onEvent={() => {}}
      />,
    );
    expect(screen.getByText(/match alerts don.t work here/)).toBeInTheDocument();
  });
});

describe('background notification controls', () => {
  it('asks again with "Allow notifications" and sends a test once allowed', async () => {
    const win = fakeWin({ permission: 'default', answer: 'granted' });
    turnOn();
    const { result } = renderHook(() => useMatchAlerts({ win }));
    expect(result.current.permission).toBe('default');
    await act(() => result.current.allow());
    expect(result.current.permission).toBe('granted');
    await act(() => result.current.sendTest());
    expect(win.Notification.mock.instances[0].title).toBe('Krikbuzz alerts are working');
    expect(result.current.testResult).toBe('sent');
  });

  it('picks up alerts turned on in another tab', () => {
    const listeners = {};
    const win = {
      ...fakeWin({ permission: 'granted' }),
      addEventListener: (type, fn) => (listeners[type] = fn),
      removeEventListener: () => {},
    };
    const { result } = renderHook(() => useMatchAlerts({ win }));
    expect(result.current.prefs.on).toBe(false);
    turnOn();
    act(() => listeners.storage({ key: PREF_KEY }));
    expect(result.current.prefs.on).toBe(true);
  });

  it('explains what to do when permission was never given, and offers a test once it is', async () => {
    const onAllow = vi.fn();
    const onTest = vi.fn();
    const prefs = { ...defaultPrefs(), on: true };
    const props = { prefs, onToggle: () => {}, onEvent: () => {}, onAllow, onTest };
    const { rerender } = render(<MatchAlertSettings {...props} permission="default" />);
    expect(screen.getByText(/aren.t allowed yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Allow notifications' }));
    expect(onAllow).toHaveBeenCalled();

    rerender(<MatchAlertSettings {...props} permission="granted" testResult="sent" />);
    await userEvent.click(screen.getByRole('button', { name: 'Send a test' }));
    expect(onTest).toHaveBeenCalled();
    expect(screen.getByText(/Test sent/)).toBeInTheDocument();
  });
});
