import { useSyncExternalStore } from 'react';

// The app's sounds (client/public/audio/<name>.mp3) and the fan's on/off choice, kept in this
// browser. Off until the fan turns it on. Web Audio, because it repeats a sound without a gap.
export const SOUND_KEY = 'krikbuzz-sound';

function saved() {
  try {
    return localStorage.getItem(SOUND_KEY) === 'on';
  } catch {
    return false; // storage blocked
  }
}

let on = saved();
let ctx = null;
const listeners = new Set();
const buffers = new Map(); // name -> promise of the decoded sound

function context() {
  const Context = window.AudioContext;
  if (!ctx && Context) ctx = new Context();
  return ctx;
}

/** Browsers keep sound blocked until the fan clicks or types; a hidden tab stays quiet. */
function wake() {
  if (!on) return;
  if (document.hidden) ctx?.suspend();
  else if (context()?.state === 'suspended') ctx.resume().catch(() => {});
}
window.addEventListener('click', wake);
window.addEventListener('keydown', wake);
document.addEventListener('visibilitychange', wake);

function load(name) {
  if (!buffers.has(name)) {
    const sound = fetch(`/audio/${name}.mp3`)
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error(res.status))))
      .then((data) => ctx.decodeAudioData(data));
    sound.catch(() => buffers.delete(name)); // try again next time
    buffers.set(name, sound);
  }
  return buffers.get(name);
}

/** Downloads a sound ahead of time, so it starts on the moment. */
export function preloadSound(name) {
  if (on && context()) load(name).catch(() => {});
}

export function setSound(value) {
  on = value;
  try {
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    // Storage blocked: the choice lasts until the page reloads.
  }
  wake();
  listeners.forEach((notify) => notify());
}

const subscribe = (notify) => {
  listeners.add(notify);
  return () => listeners.delete(notify);
};
export const useSoundOn = () => useSyncExternalStore(subscribe, () => on);

/**
 * Plays a sound and returns stop(fadeMs). A repeating sound that the browser still blocks starts
 * with the fan's first click; a single one is skipped, as its moment will have passed.
 */
export function playSound(name, { loop = false, volume = 1 } = {}) {
  if (!on || !context() || (!loop && ctx.state !== 'running')) return () => {};
  let stopped = false;
  let source = null;
  const gain = ctx.createGain();
  gain.gain.value = volume;
  gain.connect(ctx.destination);
  load(name)
    .then((buffer) => {
      if (stopped) return;
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = loop;
      source.connect(gain);
      source.start();
    })
    .catch(() => {}); // offline: the app works without sound
  return (fadeMs = 300) => {
    if (stopped) return;
    stopped = true;
    const end = ctx.currentTime + fadeMs / 1000;
    gain.gain.setValueAtTime(gain.gain.value, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0, end);
    source?.stop(end);
  };
}
