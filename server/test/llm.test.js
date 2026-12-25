import { describe, it, expect, vi } from 'vitest';
import {
  createLlm,
  DEFAULT_GROQ_MODEL,
  GROQ_URL,
  geminiUrl,
  parseModerationAnswer,
  MODERATION_SYSTEM_PROMPT,
} from '../src/ai/llm.js';

const json = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});
const groqReply = (text) => json({ choices: [{ message: { content: text } }] });
const geminiReply = (text) => json({ candidates: [{ content: { parts: [{ text }] } }] });

/** A fetch that never answers, but rejects like the real one when its signal aborts. */
const hangingFetch = (url, { signal }) =>
  new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason));
  });

/** Routes calls by provider; each handler gets (url, init). */
function fakeFetch({ groq, gemini }) {
  return vi.fn((url, init) => (url === GROQ_URL ? groq(url, init) : gemini(url, init)));
}

const keys = { groqApiKey: 'gk', geminiApiKey: 'mk', timeoutMs: 100 };
const req = { system: 'sys', prompt: 'hello', maxTokens: 20, temperature: 0.5 };

describe('createLlm().complete', () => {
  it('uses Groq first with an OpenAI-style request', async () => {
    const fetch = fakeFetch({ groq: async () => groqReply('  hi there \n'), gemini: vi.fn() });
    const llm = createLlm({ ...keys, groqModel: 'm1', fetch });

    expect(await llm.complete(req)).toBe('hi there');
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(GROQ_URL);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer gk');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body)).toEqual({
      model: 'm1',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'hello' },
      ],
      max_tokens: 20,
      temperature: 0.5,
    });
  });

  it('falls back to Gemini when Groq returns an error', async () => {
    const fetch = fakeFetch({
      groq: async () => json({}, 503),
      gemini: async () => geminiReply('from gemini'),
    });
    const llm = createLlm({ ...keys, geminiModel: 'g1', fetch });

    expect(await llm.complete(req)).toBe('from gemini');
    const [url, init] = fetch.mock.calls[1];
    expect(url).toBe(geminiUrl('g1'));
    expect(init.headers['x-goog-api-key']).toBe('mk');
    expect(JSON.parse(init.body)).toEqual({
      systemInstruction: { parts: [{ text: 'sys' }] },
      contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
      generationConfig: { maxOutputTokens: 20, temperature: 0.5 },
    });
  });

  it('times out a hanging Groq call after LLM_TIMEOUT_MS and uses Gemini', async () => {
    const fetch = fakeFetch({ groq: hangingFetch, gemini: async () => geminiReply('ok') });
    const started = Date.now();
    expect(await createLlm({ ...keys, timeoutMs: 80, fetch }).complete(req)).toBe('ok');
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('does not retry: each provider is called once, then it throws', async () => {
    const fetch = fakeFetch({ groq: async () => json({}, 500), gemini: hangingFetch });
    const llm = createLlm({ ...keys, timeoutMs: 50, fetch });

    await expect(llm.complete(req)).rejects.toThrow(/groq HTTP 500; gemini timed out/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('treats an empty answer as a failure', async () => {
    const fetch = fakeFetch({ groq: async () => groqReply('   '), gemini: async () => json({}) });
    await expect(createLlm({ ...keys, fetch }).complete(req)).rejects.toThrow(/no text/);
  });

  it('uses only the providers that have a key', async () => {
    const fetch = fakeFetch({ groq: vi.fn(), gemini: async () => geminiReply('g') });
    const llm = createLlm({ geminiApiKey: 'mk', fetch });
    expect(llm.providers).toEqual(['gemini']);
    expect(await llm.complete(req)).toBe('g');
  });

  it('throws at once when no key is configured', async () => {
    const fetch = vi.fn();
    await expect(createLlm({ fetch }).complete(req)).rejects.toThrow(/No LLM provider/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('Groq models and quota', () => {
  const bodyFor = async (groqModel) => {
    const fetch = fakeFetch({ groq: async () => groqReply('x'), gemini: vi.fn() });
    await createLlm({ ...keys, groqModel, fetch }).complete(req);
    return JSON.parse(fetch.mock.calls[0][1].body);
  };

  it('uses the default model for one Groq no longer serves, without thinking', async () => {
    const body = await bodyFor('llama-3.1-8b-instant');
    expect(body).toMatchObject({ model: DEFAULT_GROQ_MODEL, reasoning_effort: 'none' });
    expect(await bodyFor('openai/gpt-oss-20b')).toMatchObject({
      reasoning_effort: 'low',
      max_tokens: 220,
    });
  });

  it('keeps the last requests of the day for chat, Ask and summaries', async () => {
    const headers = new Headers({ 'x-ratelimit-remaining-requests': '40' });
    const gemini = vi.fn(async () => geminiReply('from gemini'));
    const fetch = fakeFetch({ groq: async () => ({ ...groqReply('x'), headers }), gemini });
    const llm = createLlm({ ...keys, fetch });
    expect(await llm.complete({ ...req, background: true })).toBe('x');
    expect(gemini).not.toHaveBeenCalled();
    // Groq's last requests are kept, so commentary moves on to Gemini.
    expect(await llm.complete({ ...req, background: true })).toBe('from gemini');
    expect(await llm.complete(req)).toBe('x');
    expect(gemini).toHaveBeenCalledTimes(1);
  });

  it('marks the error when a request limit was reached, and only then', async () => {
    const answer = (status) => async () => new Response('{}', { status });
    const failing = (groq, gemini) =>
      createLlm({ ...keys, fetch: fakeFetch({ groq: answer(groq), gemini: answer(gemini) }) });
    await expect(failing(429, 429).complete(req)).rejects.toMatchObject({ limited: true });
    await expect(failing(500, 503).complete(req)).rejects.toMatchObject({ limited: false });
  });
});

describe('classifyAbuse', () => {
  it('sends the message inside tags with the moderation prompt', async () => {
    const fetch = fakeFetch({ groq: async () => groqReply('ABUSIVE'), gemini: vi.fn() });
    expect(await createLlm({ ...keys, fetch }).classifyAbuse('you are bad')).toEqual({
      abusive: true,
    });
    const body = JSON.parse(fetch.mock.calls[0][1].body);
    expect(body.messages[0].content).toBe(MODERATION_SYSTEM_PROMPT);
    expect(body.messages[1].content).toBe('<message>\nyou are bad\n</message>');
    expect(body.temperature).toBe(0);
  });

  it('returns abusive: false for OK', async () => {
    const fetch = fakeFetch({ groq: async () => groqReply('ok.'), gemini: vi.fn() });
    expect(await createLlm({ ...keys, fetch }).classifyAbuse('nice six')).toEqual({
      abusive: false,
    });
  });

  it.each([
    ['ABUSIVE', true],
    ['abusive', true],
    [' OK ', false],
    ['Ok.', false],
  ])('parses %j', (answer, expected) => {
    expect(parseModerationAnswer(answer)).toBe(expected);
  });

  it('throws on an answer it cannot parse, so chat falls back to the local filter', () => {
    expect(() => parseModerationAnswer('I think it might be rude')).toThrow(/Unexpected/);
  });
});
