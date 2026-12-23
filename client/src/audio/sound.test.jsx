import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { HomeStage } from '../components/HomeStage.jsx';
import { SoundButton } from '../components/SoundButton.jsx';
import { SOUND_KEY, setSound } from './sound.js';
import { useCrowd } from './useCrowd.js';

let playing; // the sounds started and not stopped: { name, loop }

class FakeContext {
  state = 'running';
  currentTime = 0;
  createGain() {
    return {
      gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime() {} },
      connect() {},
    };
  }
  createBufferSource() {
    const source = {
      connect() {},
      start: () => playing.push(source),
      stop: () => (playing = playing.filter((s) => s !== source)),
    };
    return source;
  }
  decodeAudioData = async (name) => name;
  resume = async () => {};
  suspend = async () => {};
}

const names = () => playing.map((s) => s.buffer);
const pass = (ms) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  playing = [];
  vi.stubGlobal('AudioContext', FakeContext);
  vi.stubGlobal('fetch', async (url) => ({ ok: true, arrayBuffer: async () => url }));
});
afterEach(() => act(() => setSound(false)));

it('is off at first; the header button turns the helicopter on and mutes it', async () => {
  render(
    <>
      <SoundButton />
      <HomeStage>86/7</HomeStage>
    </>,
  );
  await pass(10);
  expect(names()).toEqual([]);

  fireEvent.click(screen.getByRole('button', { name: /sound off/i }));
  await pass(10);
  expect(names()).toEqual(['/audio/helicopter.mp3']);
  expect(playing[0].loop).toBe(true);
  expect(localStorage.getItem(SOUND_KEY)).toBe('on');

  fireEvent.click(screen.getByRole('button', { name: /sound on/i }));
  expect(names()).toEqual([]);
  expect(localStorage.getItem(SOUND_KEY)).toBe('off');
});

function Crowd({ type, n = 1, isBreak = false, at }) {
  useCrowd({ key: `${n}`, type, isBreak, startedAt: at });
  return null;
}

it.each('four five six noball wicket caught lbw runout stumped hattrick batwin bowlwin'.split(' '))(
  'cheers %s',
  async (type) => {
    act(() => setSound(true));
    render(<Crowd type={type} at={Date.now()} />);
    await pass(4000);
    expect(names()).toEqual(['/audio/celebration.mp3']);
  },
);

it.each('dot one two three wide bye legbye drinks rain inningsbreak overbreak'.split(' '))(
  'stays quiet for %s',
  async (type) => {
    act(() => setSound(true));
    render(<Crowd type={type} at={Date.now()} />);
    await pass(6000);
    expect(names()).toEqual([]);
  },
);

it('waits for the video to show the six, and quietens for the next ball', async () => {
  act(() => setSound(true));
  const { rerender } = render(<Crowd type="six" at={Date.now()} />);
  await pass(2000);
  expect(names()).toEqual([]);
  await pass(600);
  expect(names()).toHaveLength(1);
  rerender(<Crowd type="overbreak" n={2} isBreak at={Date.now()} />);
  expect(names()).toHaveLength(1); // a break does not cut the cheer
  rerender(<Crowd type="dot" n={3} at={Date.now()} />);
  expect(names()).toEqual([]);
});
