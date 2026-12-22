import { describe, it, expect, vi } from 'vitest';
import {
  alertContent,
  defaultPrefs,
  eventsOf,
  isAway,
  LEGACY_PREF_KEY,
  loadAlertPrefs,
  notificationSupport,
  pickAlert,
  PREF_KEY,
  requestNotificationPermission,
  saveAlertPrefs,
  showNotification,
} from './matchAlerts.js';
import { delivery, summary } from '../test/cricket.js';

const wicket = delivery(7, {
  over: 1,
  ball: 1,
  runs: 0,
  wicket: true,
  events: ['wicket'],
  after: { runs: 12, wickets: 2, overs: '1.1' },
});
const on = { ...defaultPrefs(), on: true };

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

describe('eventsOf', () => {
  it("uses the server's events, or works out wicket, four and six for older balls", () => {
    expect(eventsOf({ events: ['fifty', 'six'] })).toEqual(['fifty', 'six']);
    expect(eventsOf(delivery(1, { wicket: true, runs: 0 }))).toEqual(['wicket']);
    expect(eventsOf(delivery(1, { runs: 6, batterRuns: 6 }))).toEqual(['six']);
    expect(eventsOf(delivery(1, { runs: 4, batterRuns: 0, extra: 'bye' }))).toEqual([]);
  });
});

describe('pickAlert', () => {
  const ball = (events) => ({ type: 'ball', ball: delivery(3, { events }) });

  it('gives the most important event the fan picked', () => {
    expect(pickAlert({ type: 'ball', ball: wicket }, on)).toBe('wicket');
    expect(pickAlert(ball(['six', 'fifty']), on)).toBe('fifty');
    expect(pickAlert(ball(['wicket', 'hattrick']), on)).toBe('wicket');
    const noWickets = { ...on, events: { ...on.events, wicket: false } };
    expect(pickAlert(ball(['wicket', 'hattrick']), noWickets)).toBe('hattrick');
    expect(pickAlert(ball(['four']), { ...on, events: { ...on.events, four: false } })).toBeNull();
  });

  it.each([
    ['alerts off', { type: 'ball', ball: wicket }, defaultPrefs()],
    ['nothing happened', { type: 'ball', ball: delivery(3, { events: [] }) }, on],
    ['replayed after a reconnect', { type: 'ball', ball: wicket, replay: true }, on],
    ['other message', { type: 'chat', message: {} }, on],
  ])('stays quiet: %s', (_, msg, prefs) => {
    expect(pickAlert(msg, prefs)).toBeNull();
  });
});

describe('isAway', () => {
  it('is away when the tab is hidden or the window is not focused', () => {
    const doc = (visibilityState, focused) => ({
      document: { visibilityState, hasFocus: () => focused },
    });
    expect(isAway(doc('hidden', true))).toBe(true);
    // The old bug: a visible window behind another app counted as "watching".
    expect(isAway(doc('visible', false))).toBe(true);
    expect(isAway(doc('visible', true))).toBe(false);
  });
});

describe('alertContent', () => {
  const match = summary();

  it('names the side, score, batter and bowler for a wicket', () => {
    expect(alertContent('wicket', wicket, match)).toEqual({
      type: 'wicket',
      emoji: '☝️',
      title: 'Wicket! Harbour Hawks 12/2 (1.1 ov)',
      body: 'A. Striker out (B. Bowler bowling) · Harbour Hawks vs Desert Falcons',
      tag: 'wicket-demo-1-7',
    });
  });

  it('writes fifties, hundreds, hat-tricks, sixes and fours', () => {
    const b = delivery(9, {
      batterScore: { runs: 52, balls: 31 },
      after: { runs: 88, wickets: 1, overs: '9.3' },
    });
    expect(alertContent('fifty', b, match)).toMatchObject({
      title: 'Fifty for A. Striker!',
      body: '52 off 31 · Harbour Hawks 88/1 (9.3 ov) · Harbour Hawks vs Desert Falcons',
    });
    expect(alertContent('hundred', b, match).title).toBe('Hundred for A. Striker!');
    expect(alertContent('hattrick', b, match).title).toBe(
      'Hat-trick! B. Bowler takes three in a row',
    );
    expect(alertContent('six', b, match)).toMatchObject({
      title: 'SIX! A. Striker',
      body: 'off B. Bowler · Harbour Hawks 88/1 (9.3 ov) · Harbour Hawks vs Desert Falcons',
      tag: 'six-demo-1-9',
    });
    expect(alertContent('four', b, match).title).toBe('FOUR! A. Striker');
  });

  it('copes without the match or players', () => {
    const n = alertContent('wicket', { seq: 3, innings: 1, wicket: true }, null);
    expect(n.title).toBe('Wicket!');
    expect(n.body).toBe('Wicket');
    expect(alertContent('nope', wicket, match)).toBeNull();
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

  it('uses a registration that does not control the page yet (first visit, Android)', async () => {
    const reg = { showNotification: vi.fn(async () => {}) };
    const N = fakeNotification('granted');
    const win = {
      Notification: N,
      navigator: { serviceWorker: { controller: null, getRegistration: async () => reg } },
    };
    expect(await showNotification(note, { win })).toBe(true);
    expect(reg.showNotification).toHaveBeenCalled();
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

describe('alert preferences', () => {
  it('start off with every event picked, and are saved', () => {
    expect(loadAlertPrefs()).toEqual(defaultPrefs());
    const prefs = { on: true, events: { ...defaultPrefs().events, four: false } };
    saveAlertPrefs(prefs);
    expect(loadAlertPrefs()).toEqual(prefs);
  });

  it('keep the old wicket-alerts setting on, and survive a broken value', () => {
    localStorage.setItem(LEGACY_PREF_KEY, 'on');
    expect(loadAlertPrefs().on).toBe(true);
    localStorage.setItem(PREF_KEY, '{oops');
    expect(loadAlertPrefs()).toEqual(defaultPrefs());
  });
});
