import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ChatPanel, MAX_CHAT_CHARS } from './ChatPanel.jsx';
import { renderRouted } from '../test/renderRouted.jsx';
import { ApiError } from '../api/client.js';

const fan = { id: 'u1', name: 'Fan', role: 'fan' };
const msg = (id, text, userId = 'u2') => ({
  id,
  userId,
  name: userId === 'u1' ? 'Fan' : 'Other',
  text,
  createdAt: `2026-12-22T10:00:0${id}.000Z`,
});
const props = (extra) => ({
  messages: [],
  onSend: vi.fn().mockResolvedValue(),
  user: fan,
  ...extra,
});
const input = () => screen.getByRole('textbox', { name: 'Message' });
const send = () => screen.getByRole('button', { name: 'Send' });

afterEach(() => vi.useRealTimers());

describe('ChatPanel', () => {
  it('shows loading, then a load error with retry', async () => {
    const { rerender } = renderRouted(<ChatPanel {...props({ messages: null })} />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading chat');
    const onRetry = vi.fn();
    rerender(<ChatPanel {...props({ messages: null, loadError: 'Offline', onRetry })} />);
    expect(screen.getByRole('alert')).toHaveTextContent("Couldn't load the chat. Offline");
  });

  it('lists messages in a log, marking mine', () => {
    renderRouted(<ChatPanel {...props({ messages: [msg(1, 'Hello'), msg(2, 'Mine', 'u1')] })} />);
    const log = screen.getByRole('log', { name: 'Chat messages' });
    expect(log).toHaveTextContent('Other');
    expect(log).toHaveTextContent('Hello');
    expect(screen.getByText('Mine').closest('li')).toHaveClass('chat-mine');
  });

  it('counts characters (emoji as one) and blocks over-long messages', async () => {
    renderRouted(<ChatPanel {...props()} />);
    expect(screen.getByText(`0/${MAX_CHAT_CHARS}`)).toBeInTheDocument();
    expect(send()).toBeDisabled();

    await userEvent.type(input(), 'Six! 🏏');
    expect(screen.getByText(`6/${MAX_CHAT_CHARS}`)).toBeInTheDocument();
    expect(send()).toBeEnabled();

    await userEvent.clear(input());
    await userEvent.click(input());
    await userEvent.paste('x'.repeat(MAX_CHAT_CHARS + 3));
    expect(
      screen.getByText(`${MAX_CHAT_CHARS + 3}/${MAX_CHAT_CHARS} · 3 too many`),
    ).toBeInTheDocument();
    expect(input()).toHaveAttribute('aria-invalid', 'true');
    expect(send()).toBeDisabled();
  });

  it('sends the trimmed text and clears the input', async () => {
    const onSend = vi.fn().mockResolvedValue();
    renderRouted(<ChatPanel {...props({ onSend })} />);
    await userEvent.type(input(), '  What a catch  {Enter}');
    expect(onSend).toHaveBeenCalledWith('What a catch');
    expect(input()).toHaveValue('');
  });

  it('on 429 shows a retry countdown and disables Send until it ends', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const onSend = vi
      .fn()
      .mockRejectedValue(
        new ApiError({ status: 429, code: 'RATE_LIMITED', message: 'Slow down', retryAfter: 3 }),
      );
    renderRouted(<ChatPanel {...props({ onSend })} />);
    await userEvent.type(input(), 'spam{Enter}');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("You're sending messages too fast. Try again in 3s.");
    expect(send()).toBeDisabled();
    expect(input()).toHaveValue('spam'); // kept, to send later
    expect(input()).toHaveAttribute('aria-describedby', 'chat-count chat-error');

    act(() => vi.advanceTimersByTime(1000));
    expect(alert).toHaveTextContent('Try again in 2s.');
    act(() => vi.advanceTimersByTime(2000));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(send()).toBeEnabled();
  });

  it('on 422 says the message was blocked and keeps the text to edit', async () => {
    const onSend = vi.fn().mockRejectedValue(
      new ApiError({
        status: 422,
        code: 'MESSAGE_BLOCKED',
        message: 'Message was blocked by moderation',
      }),
    );
    renderRouted(<ChatPanel {...props({ onSend })} />);
    await userEvent.type(input(), 'rude words{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Message blocked: it looks abusive or offensive. Edit it and try again.',
    );
    expect(input()).toHaveValue('rude words');
    await userEvent.type(input(), '!');
    expect(screen.queryByRole('alert')).toBeNull(); // editing clears the error
  });

  it('asks guests to log in but still shows the messages', () => {
    renderRouted(<ChatPanel {...props({ user: null, messages: [msg(1, 'Hi')] })} />);
    expect(screen.getByText('Hi')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});
