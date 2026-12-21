import { useState } from 'react';
import { api } from '../api/client.js';
import { useCountdown } from '../hooks/useCountdown.js';
import { charCount } from './score.js';
import { LoginPrompt } from './LoginPrompt.jsx';

export const MAX_QUESTION_CHARS = 300;

/** Ask a question about the match; the server answers from live stats only, or refuses. */
export function AskPanel({ matchId, token, user }) {
  const [question, setQuestion] = useState('');
  const [result, setResult] = useState(null); // { question, answer, refused }
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [retryIn, startRetry] = useCountdown();

  const count = charCount(question);
  const tooLong = count > MAX_QUESTION_CHARS;
  const empty = question.trim() === '';

  const submit = async (event) => {
    event.preventDefault();
    if (empty || tooLong || loading || retryIn > 0) return;
    const asked = question.trim();
    setLoading(true);
    setError(null);
    try {
      const { answer, refused } = await api(`/api/matches/${matchId}/ask`, {
        method: 'POST',
        body: { question: asked },
        token,
      });
      setResult({ question: asked, answer, refused: Boolean(refused) });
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
