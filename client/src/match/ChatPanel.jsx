import { useEffect, useRef, useState } from 'react';
import { Badge } from '../components/Badge.jsx';
import { ErrorState, SkeletonList } from '../components/States.jsx';
import { useCountdown } from '../hooks/useCountdown.js';
import { charCount } from './score.js';
import { LoginPrompt } from './LoginPrompt.jsx';

export const MAX_CHAT_CHARS = 280;
const WARN_AT = MAX_CHAT_CHARS - 20;

const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** The inline message for a failed send (the 429 countdown is rendered separately). */
function sendError(err) {
  if (err.status === 422)
    return 'Message blocked: it looks abusive or offensive. Edit it and try again.';
  if (err.status === 400) return err.details?.[0]?.message ?? err.message;
  if (err.status === 401) return 'Your session has expired. Log in again to chat.';
  return err.message;
}

/** Realtime chat: messages (oldest first, newest at the bottom) and a composer. */
export function ChatPanel({ messages, loadError, onRetry, onSend, user }) {
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [sending, setSending] = useState(false);
  const [retryIn, startRetry] = useCountdown();
  const listRef = useRef(null);

  // Keep the newest message in view.
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages]);

  const count = charCount(text);
  const tooLong = count > MAX_CHAT_CHARS;
  const empty = text.trim() === '';
  const rateLimited = retryIn > 0;

  const submit = async (event) => {
    event.preventDefault();
    if (empty || tooLong || rateLimited || sending) return;
    setSending(true);
    setError(null);
    try {
      await onSend(text.trim());
      setText('');
    } catch (err) {
      if (err.status === 429) startRetry(err.retryAfter ?? 10);
      else setError(sendError(err));
    } finally {
      setSending(false);
    }
  };

  const describedBy = ['chat-count', (error || rateLimited) && 'chat-error']
    .filter(Boolean)
    .join(' ');

  return (
    <section className="chat" aria-labelledby="chat-title">
      <h2 id="chat-title" className="visually-hidden">
        Chat
      </h2>
      {loadError && !messages ? (
        <ErrorState message={`Couldn't load the chat. ${loadError}`} onRetry={onRetry} />
      ) : !messages ? (
        <SkeletonList count={3} label="Loading chat" />
      ) : messages.length === 0 ? (
        <p className="muted chat-empty">No messages yet. Say hello!</p>
      ) : (
        <ol className="chat-list" role="log" aria-label="Chat messages" ref={listRef} tabIndex={0}>
          {messages.map((m) => (
            <li key={m.id} className={m.userId === user?.id ? 'chat-msg chat-mine' : 'chat-msg'}>
              <span className="chat-name">
                {m.name}
                {m.badge && (
                  <>
                    {' '}
                    <Badge badge={m.badge} />
                  </>
                )}
              </span>
              <time className="chat-time muted" dateTime={m.createdAt}>
                {time(m.createdAt)}
              </time>
              <p className="chat-text">{m.text}</p>
            </li>
          ))}
        </ol>
      )}

      {!user ? (
        <LoginPrompt action="chat" />
      ) : (
        <form className="chat-form" onSubmit={submit} noValidate>
          <label htmlFor="chat-input" className="visually-hidden">
            Message
          </label>
          <div className="chat-row">
            <input
              id="chat-input"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setError(null);
              }}
              placeholder="Say something about the match"
              autoComplete="off"
              aria-invalid={tooLong || error ? 'true' : undefined}
              aria-describedby={describedBy}
            />
            <button
              type="submit"
              className="button"
              disabled={empty || tooLong || rateLimited || sending}
            >
              {sending ? 'Sending…' : 'Send'}
            </button>
          </div>
          <p
            id="chat-count"
            className={`chat-count ${tooLong ? 'over' : count >= WARN_AT ? 'warn' : ''}`}
            aria-live={count >= WARN_AT ? 'polite' : 'off'}
          >
            {count}/{MAX_CHAT_CHARS}
            {tooLong && ` · ${count - MAX_CHAT_CHARS} too many`}
          </p>
          {(error || rateLimited) && (
            <p id="chat-error" className="field-error" role="alert">
              {rateLimited ? `You're sending messages too fast. Try again in ${retryIn}s.` : error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
