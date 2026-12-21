import { describe, it, expect, afterEach } from 'vitest';
import { normalize, isBlockedLocally, moderate } from '../src/lib/moderation.js';
import { setLlm, createFakeLlm } from '../src/lib/llm.js';

afterEach(() => setLlm(createFakeLlm()));

describe('normalize', () => {
  it('lowercases, strips accents and maps leetspeak', () => {
    expect(normalize('ChÜt1y@ h0!').words).toEqual(['chutiya', 'hoi']);
  });

  it('squashes separators and repeated letters', () => {
    expect(normalize('f.u.c.k').squashed).toBe('fuck');
    expect(normalize('F u U u C k').squashed).toBe('fuck');
    expect(normalize('fuuuuuck').squashed).toBe('fuck');
  });

  it('cuts runs of 3+ letters to 2 in words', () => {
    expect(normalize('asssss gooool').words).toEqual(['ass', 'gool']);
  });
});

describe('isBlockedLocally', () => {
  it.each([
    'fuck this',
    'F.U.C.K',
    'fuuuuck off',
    'f u c k',
    'ph0ck... no, FUCK',
    'you are a chutiya',
    'CH00TIYA',
    'chut1ya',
    'teri maa ki... madarchod',
    'behen-chod',
    'bhosdike',
    'kya gandu batting hai',
    'BC kya kar raha hai',
    'saala harami',
    'kutte',
    'what an a$$',
    'asssss',
    'motherfucker',
  ])('blocks %j', (text) => {
    expect(isBlockedLocally(text)).toBe(true);
  });

  it.each([
    'What a classic cover drive!',
    'Pass the ball to the keeper',
    'as good as it gets',
    'Assess the pitch before the toss',
    'Scunthorpe would approve',
    'bhai kya shot hai, six!',
    'Shabaash! 4 runs',
    'Dickie Bird was a great umpire', // "dick" only matches as a whole word
    'Bichhoo bowled a beauty',
    'Over 13: 4, 1, 0, 6',
    '😀🏏 great over',
  ])('allows %j', (text) => {
    expect(isBlockedLocally(text)).toBe(false);
  });
});

describe('moderate', () => {
  it('blocks locally without calling the classifier', async () => {
    let calls = 0;
    setLlm({ classifyAbuse: async () => (calls++, { abusive: false }) });
    expect(await moderate('chutiya')).toEqual({
      allowed: false,
      reason: 'blocklist',
      moderatedBy: 'local',
    });
    expect(calls).toBe(0);
  });

  it('blocks what the classifier flags', async () => {
    setLlm({ classifyAbuse: async () => ({ abusive: true }) });
    expect(await moderate('subtle insult')).toMatchObject({ allowed: false, reason: 'classifier' });
  });

  it('allows clean text the classifier accepts', async () => {
    expect(await moderate('great shot')).toEqual({
      allowed: true,
      reason: null,
      moderatedBy: 'llm',
    });
  });

  it('falls back to the local filter when the classifier times out', async () => {
    setLlm({ classifyAbuse: () => new Promise(() => {}) }); // never answers
    const started = Date.now();
    expect(await moderate('great shot', { timeoutMs: 50 })).toEqual({
      allowed: true,
      reason: null,
      moderatedBy: 'local-fallback',
    });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('falls back to the local filter when the classifier throws', async () => {
    setLlm({
      classifyAbuse: () => {
        throw new Error('provider down');
      },
    });
    expect(await moderate('great shot')).toMatchObject({
      allowed: true,
      moderatedBy: 'local-fallback',
    });
  });
});
