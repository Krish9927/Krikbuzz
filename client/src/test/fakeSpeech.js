import { vi } from 'vitest';

/**
 * A fake SpeechRecognition. Each `new` instance is pushed to FakeRecognition.instances; drive it
 * with hear(text), fail(code) and end().
 */
export function makeFakeRecognition() {
  class FakeRecognition {
    static instances = [];
    constructor() {
      FakeRecognition.instances.push(this);
      this.start = vi.fn();
      this.stop = vi.fn(() => this.end());
      this.abort = vi.fn(() => {
        this.onerror?.({ error: 'aborted' });
        this.end();
      });
    }
    hear(text) {
      this.onresult?.({ results: [[{ transcript: text }]] });
    }
    fail(code) {
      this.onerror?.({ error: code });
    }
    end() {
      this.onend?.();
    }
  }
  return FakeRecognition;
}

/** A fake speechSynthesis plus its SpeechSynthesisUtterance. */
export function makeFakeSynth() {
  const speechSynthesis = { speak: vi.fn(), cancel: vi.fn() };
  function SpeechSynthesisUtterance(text) {
    this.text = text;
  }
  return { speechSynthesis, SpeechSynthesisUtterance };
}
