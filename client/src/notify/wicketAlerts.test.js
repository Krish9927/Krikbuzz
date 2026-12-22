import { describe, it, expect, vi } from 'vitest';
import {
  loadAlertPref,
  notificationSupport,
  requestNotificationPermission,
  saveAlertPref,
  shouldNotify,
  showNotification,
  wicketNotification,
} from './wicketAlerts.js';
import { delivery, summary } from '../test/cricket.js';

const wicket = delivery(7, {
  over: 1,
  ball: 1,
  runs: 0,
  wicket: true,
  after: { runs: 12, wickets: 2, overs: '1.1' },
});
const on = { hidden: true, enabled: true, permission: 'granted' };

function fakeNotification(permission = 'default', answer = 'granted') {
  const N = vi.fn(function (title, options) {
    this.title = title;
    this.options = options;
    this.close = vi.fn();
  });
  N.permission = permission;
  N.requestPermission = vi.fn(async () => answer);
  return N;
}

describe('notificationSupport', () => {
  it('reports the permission, or unsupported', () => {
    expect(notificationSupport({})).toBe('unsupported');
    expect(notificationSupport({ Notification: fakeNotification('granted') })).toBe('granted');
  });

  it('asks for permission and survives a throwing prompt', async () => {
    const N = fakeNotification('default', 'granted');
    expect(await requestNotificationPermission({ Notification: N })).toBe('granted');
    N.requestPermission = vi.fn(async () => {
      throw new Error('blocked');
    });
    expect(await requestNotificationPermission({ Notification: N })).toBe('denied');
    expect(await requestNotificationPermission({})).toBe('unsupported');
  });
});

describe('shouldNotify', () => {
  it('fires for a live wicket while the tab is hidden', () => {
    expect(shouldNotify({ type: 'ball', ball: wicket }, on)).toBe(true);
  });

  it.each([
    ['tab visible', { type: 'ball', ball: wicket }, { ...on, hidden: false }],
    ['alerts off', { type: 'ball', ball: wicket }, { ...on, enabled: false }],
    ['no permission', { type: 'ball', ball: wicket }, { ...on, permission: 'default' }],
    ['not a wicket', { type: 'ball', ball: delivery(3) }, on],
    ['replayed after a reconnect', { type: 'ball', ball: wicket, replay: true }, on],
    ['other message', { type: 'chat', message: {} }, on],
  ])('stays quiet: %s', (_, msg, ctx) => {
    expect(shouldNotify(msg, ctx)).toBe(false);
  });
});

describe('wicketNotification', () => {
  it('names the side, score, batter and bowler', () => {
    expect(wicketNotification(wicket, summary())).toEqual({
      title: 'Wicket! Harbour Hawks 12/2 (1.1 ov)',
      body: 'A. Striker out (B. Bowler bowling) · Harbour Hawks vs Desert Falcons',
      tag: 'wicket-demo-1-7',
    });
  });

  it('copes without the match or players', () => {
    const n = wicketNotification({ seq: 3, innings: 1, wicket: true }, null);
    expect(n.title).toBe('Wicket!');
    expect(n.body).toBe('Wicket');
  });
});

describe('showNotification', () => {
  const note = { title: 'Wicket!', body: 'b', tag: 't' };

  it('uses the service worker registration when the page has one', async () => {
    const reg = { showNotification: vi.fn(async () => {}) };
    const N = fakeNotification('granted');
    const win = {
      Notification: N,
      navigator: { serviceWorker: { controller: {}, ready: Promise.resolve(reg) } },
    };
    expect(await showNotification(note, { win, url: '/match/demo' })).toBe(true);
    expect(reg.showNotification).toHaveBeenCalledWith(
      'Wicket!',
      expect.objectContaining({ body: 'b', tag: 't', data: { url: '/match/demo' } }),
    );
    expect(N).not.toHaveBeenCalled();
  });

  it('falls back to new Notification, and focuses the tab on click', async () => {
    const N = fakeNotification('granted');
    const win = { Notification: N, navigator: {}, focus: vi.fn() };
    expect(await showNotification(note, { win })).toBe(true);
    const n = N.mock.instances[0];
    expect(n.title).toBe('Wicket!');
    n.onclick();
    expect(win.focus).toHaveBeenCalled();
    expect(n.close).toHaveBeenCalled();
  });

  it('returns false instead of throwing', async () => {
    const win = {
      Notification: vi.fn(() => {
        throw new TypeError('Illegal constructor');
      }),
    };
    expect(await showNotification(note, { win })).toBe(false);
  });
});

describe('alert preference', () => {
  it('is off until saved on', () => {
    expect(loadAlertPref()).toBe(false);
    saveAlertPref(true);
    expect(loadAlertPref()).toBe(true);
    saveAlertPref(false);
    expect(loadAlertPref()).toBe(false);
  });
});
