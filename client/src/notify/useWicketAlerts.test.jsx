import { describe, it, expect, vi } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useWicketAlerts } from './useWicketAlerts.js';
import { WicketAlertToggle } from './WicketAlertToggle.jsx';
import { delivery, summary } from '../test/cricket.js';

function fakeWin({ permission = 'default', answer = 'granted', hidden = true } = {}) {
  const N = vi.fn(function (title, options) {
    this.title = title;
    this.options = options;
  });
  N.permission = permission;
  N.requestPermission = vi.fn(async () => {
    N.permission = answer;
    return answer;
  });
  return {
    Notification: N,
    navigator: {},
    document: { visibilityState: hidden ? 'hidden' : 'visible' },
    location: { href: 'https://krikbuzz.test/match/demo' },
  };
}

const wicketMsg = {
  type: 'ball',
  ball: delivery(4, { wicket: true, runs: 0, after: { runs: 3, wickets: 1, overs: '0.4' } }),
};

describe('useWicketAlerts', () => {
  it('asks permission on the first toggle, then notifies on a hidden-tab wicket', async () => {
    const win = fakeWin();
    const { result } = renderHook(() => useWicketAlerts({ win }));
    expect(result.current.enabled).toBe(false);
    await act(() => result.current.toggle());
    expect(win.Notification.requestPermission).toHaveBeenCalledTimes(1);
    expect(result.current.enabled).toBe(true);
    expect(localStorage.getItem('krikbuzz:wicketAlerts')).toBe('on');
    act(() => result.current.onMessage({ type: 'hello', match: summary() }));

    act(() => result.current.onMessage({ type: 'ball', ball: delivery(5) }));
    expect(win.Notification).not.toHaveBeenCalled();
    await act(async () => result.current.onMessage(wicketMsg));
    expect(win.Notification).toHaveBeenCalledTimes(1);
    expect(win.Notification.mock.instances[0].title).toBe('Wicket! Harbour Hawks 3/1 (0.4 ov)');
  });

  it('stays quiet while the tab is visible', async () => {
    const win = fakeWin({ permission: 'granted', hidden: false });
    localStorage.setItem('krikbuzz:wicketAlerts', 'on');
    const { result } = renderHook(() => useWicketAlerts({ win }));
    expect(result.current.enabled).toBe(true);
    await act(async () => result.current.onMessage(wicketMsg));
    expect(win.Notification).not.toHaveBeenCalled();
  });

  it('stays off when permission is refused, and can be turned off again', async () => {
    const win = fakeWin({ answer: 'denied' });
    const { result } = renderHook(() => useWicketAlerts({ win }));
    await act(() => result.current.toggle());
    expect(result.current.permission).toBe('denied');
    expect(result.current.enabled).toBe(false);

    const granted = fakeWin({ permission: 'granted' });
    localStorage.setItem('krikbuzz:wicketAlerts', 'on');
    const second = renderHook(() => useWicketAlerts({ win: granted })).result;
    await act(() => second.current.toggle());
    expect(second.current.enabled).toBe(false);
    expect(localStorage.getItem('krikbuzz:wicketAlerts')).toBe('off');
  });
});

describe('WicketAlertToggle', () => {
  it('shows a pressed bell button', async () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <WicketAlertToggle permission="default" enabled={false} onToggle={onToggle} />,
    );
    const button = screen.getByRole('button', { name: /Wicket alerts off/ });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(button);
    expect(onToggle).toHaveBeenCalled();
    rerender(<WicketAlertToggle permission="granted" enabled onToggle={onToggle} />);
    expect(screen.getByRole('button', { name: /Wicket alerts on/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('explains a block and hides itself when unsupported', () => {
    const { rerender, container } = render(
      <WicketAlertToggle permission="denied" enabled={false} onToggle={() => {}} />,
    );
    expect(screen.getByText(/Wicket alerts are blocked/)).toBeInTheDocument();
    rerender(<WicketAlertToggle permission="unsupported" enabled={false} onToggle={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
