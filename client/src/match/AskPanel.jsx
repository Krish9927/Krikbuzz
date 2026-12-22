import { useEffect, useRef, useState } from 'react';
import { api } from '../api/client.js';
import {
  canSpeak,
  getRecognition,
  listenOnce,
  loadSpeakPref,
  saveSpeakPref,
  speak,
  stopSpeaking,
} from '../voice/speech.js';
import { useCountdown } from '../hooks/useCountdown.js';
import { charCount } from './score.js';
import { LoginPrompt } from './LoginPrompt.jsx';

export const MAX_QUESTION_CHARS = 300;

const speechLang = () => globalThis.navigator?.language || 'en-US';

/**
 * Ask a question about the match; the server answers from live stats only, or refuses.
 * Where the browser supports it the fan can also ask by voice and hear the answer read aloud.
 */
export function AskPanel({ matchId, token, user }) {
  const [question, setQuestion] = useState('');
  const [Recognition] = useState(() => getRecognition());
  const [speechOut] = useState(() => canSpeak());
  const [readAloud, setReadAloud] = useState(() => speechOut && loadSpeakPref());
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState(null);
  const sessionRef = useRef(null);
  const [result, setResult] = useState(null); // { question, answer, refused }
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [retryIn, startRetry] = useCountdown();

  const count = charCount(question);
  const tooLong = count > MAX_QUESTION_CHARS;
  const empty = question.trim() === '';

  // Leaving the panel stops the microphone and any answer being read out.
  useEffect(
    () => () => {
      sessionRef.current?.abort();
      stopSpeaking();
    },
    [],
  );

  const ask = async (asked) => {
    if (!asked || charCount(asked) > MAX_QUESTION_CHARS || loading || retryIn > 0) return;
    setLoading(true);
    setError(null);
    try {
      const { answer, refused } = await api(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        body: { question: asked },
        token,
      });
      setResult({ question: asked, answer, refused: Boolean(refused) });
      if (readAloud) speak(answer, { lang: speechLang() });
    } catch (err) {
      if (err.status === 429) startRetry(err.retryAfter ?? 60);
      setError(
        err.status === 401
          ? 'Your session has expired. Log in again to ask.'
          : err.status === 429
            ? 'Too many questions.'
            : err.message,
      );
    } finally {
      setLoading(false);
    }
  };

  const submit = (event) => {
    event.preventDefault();
    if (!empty && !tooLong) ask(question.trim());
  };

  /** Mic button: listen for one question, fill it in, and ask it. A second press stops early. */
  const listen = async () => {
    if (listening) {
      sessionRef.current?.stop();
      return;
    }
    stopSpeaking();
    setVoiceError(null);
    setListening(true);
    const session = listenOnce({ Recognition, lang: speechLang() });
    sessionRef.current = session;
    try {
      const heard = await session.done;
      if (heard) {
        setQuestion(heard);
        await ask(heard);
      }
    } catch (err) {
      setVoiceError(err.message);
    } finally {
      if (sessionRef.current === session) sessionRef.current = null;
      setListening(false);
    }
  };

  const toggleReadAloud = (event) => {
    const on = event.target.checked;
    setReadAloud(on);
    saveSpeakPref(on);
    if (!on) stopSpeaking();
  };

  if (!user) return <LoginPrompt action="ask about the match" />;

  return (
    <section className="ask" aria-labelledby="ask-title">
      <h2 id="ask-title" className="visually-hidden">
        Ask the match
      </h2>
      <form onSubmit={submit} noValidate>
        <label htmlFor="ask-input">Ask about this match</label>
        <p id="ask-hint" className="field-hint">
          For example: “Who is the top scorer?” or “How many do they need?”
        </p>
        <div className="chat-row">
          <input
            id="ask-input"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            autoComplete="off"
            aria-invalid={tooLong ? 'true' : undefined}
            aria-describedby={`ask-hint${error ? ' ask-error' : ''}`}
          />
          {Recognition && (
            <button
              type="button"
              className={`button button-secondary mic${listening ? ' mic-on' : ''}`}
              aria-label="Ask by voice"
              aria-pressed={listening}
              onClick={listen}
              disabled={loading || retryIn > 0}
              title={listening ? 'Listening: press to stop' : 'Ask by voice'}
            >
              <span aria-hidden="true">🎤</span>
            </button>
          )}
          <button
            type="submit"
            className="button"
            disabled={empty || tooLong || loading || retryIn > 0}
          >
            {loading ? 'Asking…' : 'Ask'}
          </button>
        </div>
        {tooLong && (
          <p className="chat-count over">
            {count}/{MAX_QUESTION_CHARS}: shorten your question
          </p>
        )}
        <div className="voice-row">
          {listening && (
            <p className="muted" role="status">
              Listening… ask your question.
            </p>
          )}
          {voiceError && (
            <p className="field-error" role="alert">
              {voiceError}
            </p>
          )}
          {!Recognition && (
            <p className="muted field-hint">
              Voice questions aren&rsquo;t supported in this browser. Type your question instead.
            </p>
          )}
          {speechOut && (
            <label className="checkbox">
              <input type="checkbox" checked={readAloud} onChange={toggleReadAloud} /> Read answers
              aloud
            </label>
          )}
        </div>
      </form>

      <div aria-live="polite" aria-busy={loading} className="ask-output">
        {loading && <p className="muted">Looking at the live stats…</p>}
        {error && !loading && (
          <p id="ask-error" className="field-error" role="alert">
            {error}
            {retryIn > 0 && ` Try again in ${retryIn}s.`}
          </p>
        )}
        {result && !loading && (
          <figure className={`card answer ${result.refused ? 'answer-refused' : ''}`}>
            <figcaption className="muted">You asked: {result.question}</figcaption>
            <p data-testid="answer">{result.answer}</p>
            {result.refused && (
              <p className="muted answer-note">
                I only answer questions about this match&rsquo;s live stats.
              </p>
            )}
          </figure>
        )}
      </div>
    </section>
  );
}
