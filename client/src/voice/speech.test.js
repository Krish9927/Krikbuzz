import { describe, it, expect } from 'vitest';
import {
  SpeechError,
  canSpeak,
  getRecognition,
  listenOnce,
  loadSpeakPref,
  saveSpeakPref,
  speak,
  stopSpeaking,
} from './speech.js';
import { makeFakeRecognition, makeFakeSynth } from '../test/fakeSpeech.js';

describe('support checks', () => {
  it('finds the standard or webkit recogniser, or none', () => {
    const R = makeFakeRecognition();
    expect(getRecognition({ SpeechRecognition: R })).toBe(R);
    expect(getRecognition({ webkitSpeechRecognition: R })).toBe(R);
    expect(getRecognition({})).toBeNull();
  });

  it('knows when it can speak', () => {
    expect(canSpeak(makeFakeSynth())).toBe(true);
    expect(canSpeak({})).toBe(false);
  });
});

describe('listenOnce', () => {
  const start = () => {
    const Recognition = makeFakeRecognition();
    const session = listenOnce({ Recognition, lang: 'en-GB' });
    return { session, rec: Recognition.instances[0] };
  };

  it('resolves with what was heard', async () => {
    const { session, rec } = start();
    expect(rec.start).toHaveBeenCalled();
    expect(rec.lang).toBe('en-GB');
    expect(rec.interimResults).toBe(false);
    rec.hear('  who is the top scorer ');
    rec.end();
    await expect(session.done).resolves.toBe('who is the top scorer');
  });

  it('keeps the transcript when stopped by the fan', async () => {
    const { session, rec } = start();
    rec.hear('score please');
    session.stop();
    await expect(session.done).resolves.toBe('score please');
  });

  it('resolves empty when aborted', async () => {
    const { session } = start();
    session.abort();
    await expect(session.done).resolves.toBe('');
  });

  it.each([
    ['not-allowed', /Microphone access is blocked/],
    ['no-speech', /Didn't catch that/],
    ['audio-capture', /No microphone found/],
    ['network', /needs a connection/],
    ['something-new', /Voice input failed/],
  ])('maps the %s error to a helpful message', async (code, message) => {
    const { session, rec } = start();
    rec.fail(code);
    rec.end();
    const err = await session.done.catch((e) => e);
    expect(err).toBeInstanceOf(SpeechError);
    expect(err.code).toBe(code);
    expect(err.message).toMatch(message);
  });

  it('treats silence as no-speech', async () => {
    const { session, rec } = start();
    rec.end();
    await expect(session.done).rejects.toMatchObject({ code: 'no-speech' });
  });

  it('rejects when the recogniser will not start', async () => {
    const Recognition = makeFakeRecognition();
    class Broken extends Recognition {
      constructor() {
        super();
        this.start = () => {
          throw new Error('InvalidStateError');
        };
      }
    }
    await expect(listenOnce({ Recognition: Broken }).done).rejects.toBeInstanceOf(SpeechError);
  });
});

describe('speak', () => {
  it('reads text aloud, cutting off the previous answer', () => {
    const win = makeFakeSynth();
    expect(speak('Hawks are 23 for 1.', { win, lang: 'en-GB' })).toBe(true);
    expect(win.speechSynthesis.cancel).toHaveBeenCalled();
    const utterance = win.speechSynthesis.speak.mock.calls[0][0];
    expect(utterance.text).toBe('Hawks are 23 for 1.');
    expect(utterance.lang).toBe('en-GB');
    stopSpeaking(win);
    expect(win.speechSynthesis.cancel).toHaveBeenCalledTimes(2);
  });

  it('does nothing when unsupported or empty', () => {
    expect(speak('hi', { win: {} })).toBe(false);
    expect(speak('', { win: makeFakeSynth() })).toBe(false);
    expect(() => stopSpeaking({})).not.toThrow();
  });

  it('remembers the read-aloud choice', () => {
    expect(loadSpeakPref()).toBe(false);
    saveSpeakPref(true);
    expect(loadSpeakPref()).toBe(true);
  });
});
