// Voice for Ask the match, on the Web Speech API: speech-to-text for the question and
// text-to-speech for the answer. Both are optional browser features (Firefox has no speech
// recognition, for example), so every caller checks support first and falls back to typing.

/** The SpeechRecognition constructor, or null when the browser has none. */
export function getRecognition(win = globalThis) {
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}

/** Can this browser read text aloud? */
export function canSpeak(win = globalThis) {
  return Boolean(win.speechSynthesis && typeof win.SpeechSynthesisUtterance === 'function');
}

const MESSAGES = {
  'not-allowed': 'Microphone access is blocked. Allow it for this site, or type your question.',
  'service-not-allowed': 'Voice input is turned off in this browser. Type your question instead.',
  'no-speech': "Didn't catch that. Try again, or type your question.",
  'audio-capture': 'No microphone found. Type your question instead.',
  network: 'Voice input needs a connection. Type your question instead.',
};

/** A failed listen; `code` is the browser's error code, `message` is for the fan. */
export class SpeechError extends Error {
  constructor(code) {
    super(MESSAGES[code] ?? 'Voice input failed. Type your question instead.');
    this.code = code;
  }
}

/**
 * Listens for one phrase. Returns { done, stop, abort }: done resolves to the transcript ('' if
 * aborted) or rejects with a SpeechError; stop() ends listening and keeps what was heard.
 */
export function listenOnce({ Recognition, lang }) {
  const rec = new Recognition();
  rec.lang = lang;
  rec.continuous = false;
  rec.interimResults = false;
  rec.maxAlternatives = 1;

  let transcript = '';
  let failure = null;
  let aborted = false;
  const done = new Promise((resolve, reject) => {
    rec.onresult = (event) => {
      const parts = Array.from(event.results ?? [], (r) => r[0]?.transcript ?? '');
      transcript = parts.join(' ').trim();
    };
    rec.onerror = (event) => {
      if (event.error === 'aborted') aborted = true;
      else failure = new SpeechError(event.error);
    };
    // 'end' always comes last, after any result or error.
    rec.onend = () => {
      if (aborted) resolve('');
      else if (failure) reject(failure);
      else if (transcript) resolve(transcript);
      else reject(new SpeechError('no-speech'));
    };
  });

  try {
    rec.start();
  } catch {
    return { done: Promise.reject(new SpeechError('start')), stop() {}, abort() {} };
  }
  return { done, stop: () => rec.stop(), abort: () => rec.abort() };
}

/** Reads text aloud, cutting off anything still being read. Returns false when unsupported. */
export function speak(text, { win = globalThis, lang } = {}) {
  if (!canSpeak(win) || !text) return false;
  win.speechSynthesis.cancel();
  const utterance = new win.SpeechSynthesisUtterance(text);
  if (lang) utterance.lang = lang;
  win.speechSynthesis.speak(utterance);
  return true;
}

export function stopSpeaking(win = globalThis) {
  if (canSpeak(win)) win.speechSynthesis.cancel();
}

const SPEAK_KEY = 'krikbuzz:speakAnswers';

export function loadSpeakPref(storage = localStorage) {
  try {
    return storage.getItem(SPEAK_KEY) === 'on';
  } catch {
    return false;
  }
}

export function saveSpeakPref(on, storage = localStorage) {
  try {
    storage.setItem(SPEAK_KEY, on ? 'on' : 'off');
  } catch {
    // Private mode: the choice lasts for this page only.
  }
}
