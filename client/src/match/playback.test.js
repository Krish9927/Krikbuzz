import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIP_GRACE_MS, createPlayback, presentFeed } from './playback.js';

const ball = (seq, ...types) => ({
  type: 'ball',
  ball: { seq },
  match: { after: seq },
  scenes: types.map((type) => ({ type, ms: 5000 })),
});

let hidden;
let out;
let view;
let p;
const got = () => out.map((m) => m.ball?.seq ?? m.type);
const playing = () => view.scene?.type ?? null;

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  out = [];
  p = createPlayback({
    deliver: (m) => out.push(m),
    onChange: (v) => (view = v),
    isHidden: () => hidden,
  });
  p.receive({ type: 'hello', match: { after: 0 } });
  out = [];
});
afterEach(() => vi.useRealTimers());

describe('playback', () => {
  it('holds a result until its clip ends, and the next ball until then too', () => {
    p.receive(ball(1, 'four'));
    p.receive(ball(2, 'dot'));
    expect(playing()).toBe('four');
    expect(got()).toEqual([]);
    const feed = { match: { after: 2 }, balls: [{ seq: 0 }, { seq: 1 }, { seq: 2 }] };
    expect(presentFeed(feed, view)).toEqual({ match: { after: 0 }, balls: [{ seq: 0 }] });

    p.ended('1:0');
    expect(got()).toEqual([1]);
    expect(playing()).toBe('dot');
    expect(presentFeed(feed, view).match).toEqual({ after: 1 });
    p.ended('2:0');
    expect(got()).toEqual([1, 2]);
    expect(presentFeed(feed, view)).toBe(feed);
  });

  it('plays the break after the ball, with the score already out', () => {
    p.receive(ball(1, 'dot', 'inningsbreak'));
    expect(view.scene.playEndsAt - view.scene.startedAt).toBe(10_000);
    p.ended('1:0');
    expect(got()).toEqual([1]);
    expect(view.scene).toMatchObject({ type: 'inningsbreak', isBreak: true });
    p.ended('1:0'); // a late event from the previous clip changes nothing
    expect(playing()).toBe('inningsbreak');
    p.ended('1:1');
    expect(playing()).toBe(null);
  });

  it('keeps points with their ball, and a new match until the winners are shown', () => {
    p.receive(ball(1, 'six', 'batwin'));
    p.receive({ type: 'leaderboard' });
    p.receive({ type: 'chat' });
    expect(got()).toEqual(['chat']);
    p.receive({ type: 'cycle', match: { after: 'new' } });
    p.ended('1:0');
    expect(got()).toEqual(['chat', 1, 'leaderboard']);
    p.ended('1:1');
    expect(got().at(-1)).toBe('cycle');
  });

  it('plays the toss after the new match opens, and keeps its result and points secret', () => {
    p.receive(ball(1, 'six', 'batwin'));
    p.receive({ type: 'cycle', match: { cycle: 2 } });
    p.receive({
      type: 'toss',
      match: { cycle: 2, won: true },
      scenes: [{ type: 'toss', kit: 'red', ms: 5000 }],
    });
    p.receive({ type: 'board' });
    p.ended('1:0');
    expect(got()).toEqual([1]);
    p.ended('1:1');
    expect(got()).toEqual([1, 'cycle']);
    expect(view.scene).toMatchObject({ key: 'toss2:0', type: 'toss', kit: 'red' });
    expect(presentFeed({ match: { won: true }, balls: [] }, view).match).toEqual({ cycle: 2 });
    p.receive(ball(2, 'dot')); // early: waits for the coin
    p.ended('toss2:0');
    expect(got()).toEqual([1, 'cycle', 'toss', 'board']);
    expect(playing()).toBe('dot');
  });

  it('shows the score when the video does, and follows a video that started late', () => {
    p.receive(ball(1, 'four', 'overbreak'));
    vi.advanceTimersByTime(4000); // still loading
    p.progress('1:0', 100);
    p.progress('1:0', 2500);
    expect(got()).toEqual([]);
    p.progress('1:0', 2700);
    expect(got()).toEqual([1]);
    expect(playing()).toBe('four'); // the clip plays on with the new score
    vi.advanceTimersByTime(2200); // past the time it would have ended if it had started at once
    expect(playing()).toBe('four');
    p.ended('1:0');
    expect(playing()).toBe('overbreak');
    expect(got()).toEqual([1]);
  });

  it('shows the score at the same moment without a video', () => {
    p.receive(ball(1, 'one'));
    p.useClock('1:0');
    vi.advanceTimersByTime(3200);
    expect(got()).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(got()).toEqual([1]);
    expect(playing()).toBe('one');
  });

  it('keeps the board of an innings until its last clip has ended', () => {
    p.receive(ball(1, 'wicket', 'inningsbreak'));
    p.progress('1:0', 4000);
    expect(got()).toEqual([]);
    p.ended('1:0');
    expect(got()).toEqual([1]);
  });

  it('moves on when a clip stalls, and by the clock when there is no video', () => {
    p.receive(ball(1, 'dot'));
    vi.advanceTimersByTime(5000 + CLIP_GRACE_MS - 1);
    expect(got()).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(got()).toEqual([1]);
    p.receive(ball(2, 'dot'));
    p.useClock('2:0');
    vi.advanceTimersByTime(5000);
    expect(got()).toEqual([1, 2]);
  });

  it('skips to the newest ball when it falls two behind', () => {
    p.receive(ball(1, 'dot'));
    p.receive(ball(2, 'one'));
    p.receive(ball(3, 'two'));
    expect(got()).toEqual([1, 2]);
    expect(playing()).toBe('two');
  });

  it('never delays history, reconnects or a hidden tab', () => {
    p.receive({ ...ball(1, 'dot'), replay: true });
    expect(got()).toEqual([1]);
    p.receive(ball(2, 'dot'));
    p.receive({ type: 'hello', match: { after: 2 } });
    expect(got()).toEqual([1, 2, 'hello']);
    p.receive(ball(3, 'dot'));
    hidden = true;
    p.hide();
    p.receive(ball(4, 'dot'));
    expect(got()).toEqual([1, 2, 'hello', 3, 4]);
    expect(playing()).toBe(null);
  });

  it('shows a fast-forwarded result as much sooner as the video runs faster', () => {
    const msg = ball(1, 'four'); // shows it 2600 ms in
    msg.scenes = [{ type: 'four', ms: 2000, rate: 2 }];
    p.receive(msg);
    expect(view.scene.rate).toBe(2);
    p.progress('1:0', 1250);
    expect(got()).toEqual([]);
    p.progress('1:0', 1300);
    expect(got()).toEqual([1]);
  });

  it('plays breaks and the toss over the next balls, one after the other', () => {
    p.receive({ ...ball(1, 'six'), overlay: { type: 'batwin', ms: 5000, text: 'A won' } });
    p.receive({ type: 'cycle', match: { cycle: 2 }, overlay: { type: 'toss', ms: 5000 } });
    expect(view.overlay).toBe(null); // would give the result away
    p.ended('1:0');
    expect(got()).toEqual([1, 'cycle']);
    expect(view.overlay).toMatchObject({ key: 'batwin:1', text: 'A won' });
    p.receive(ball(2, 'dot'));
    expect(playing()).toBe('dot');
    vi.advanceTimersByTime(5000);
    expect(view.overlay).toMatchObject({ key: 'toss:2' });
    vi.advanceTimersByTime(5000);
    expect(view.overlay).toBe(null);
  });
});
