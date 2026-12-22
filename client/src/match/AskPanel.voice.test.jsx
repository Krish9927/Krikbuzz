import { describe, it, expect, vi } from 'vitest';
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AskPanel } from './AskPanel.jsx';
import { renderRouted } from '../test/renderRouted.jsx';
import { mockFetch, sentBody } from '../test/fetchMock.js';
import { makeFakeRecognition, makeFakeSynth } from '../test/fakeSpeech.js';

const fan = { id: 'u1', name: 'Fan', role: 'fan' };
const render = () => renderRouted(<AskPanel matchId="demo" token="jwt" user={fan} />);
const mic = () => screen.getByRole('button', { name: 'Ask by voice' });
const answers = (answer = 'Hawk A, 14 off 9.') =>
  mockFetch({ 'POST /api/matches/demo/ask': () => [200, { answer, refused: false }] });

function withVoice() {
  const Recognition = makeFakeRecognition();
  const synth = makeFakeSynth();
  vi.stubGlobal('SpeechRecognition', Recognition);
  vi.stubGlobal('speechSynthesis', synth.speechSynthesis);
  vi.stubGlobal('SpeechSynthesisUtterance', synth.SpeechSynthesisUtterance);
  return { Recognition, synth };
}

describe('AskPanel voice', () => {
  it('asks a spoken question', async () => {
    const { Recognition } = withVoice();
    const fetch = answers();
    render();
    await userEvent.click(mic());
    expect(mic()).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Listening… ask your question.')).toBeInTheDocument();
    const rec = Recognition.instances[0];
    await act(async () => {
      rec.hear('who is the top scorer');
      rec.end();
    });
    expect(await screen.findByTestId('answer')).toHaveTextContent('Hawk A, 14 off 9.');
    expect(sentBody(fetch, '/ask')).toEqual({ question: 'who is the top scorer' });
    expect(screen.getByRole('textbox', { name: 'Ask about this match' })).toHaveValue(
      'who is the top scorer',
    );
    expect(mic()).toHaveAttribute('aria-pressed', 'false');
  });

  it('stops listening on a second press and keeps what was heard', async () => {
    const { Recognition } = withVoice();
    answers();
    render();
    await userEvent.click(mic());
    const rec = Recognition.instances[0];
    rec.hear('score');
    await userEvent.click(mic());
    expect(rec.stop).toHaveBeenCalled();
    expect(await screen.findByTestId('answer')).toBeInTheDocument();
  });

  it('explains a blocked microphone and still allows typing', async () => {
    const { Recognition } = withVoice();
    const fetch = answers();
    render();
    await userEvent.click(mic());
    await act(async () => {
      Recognition.instances[0].fail('not-allowed');
      Recognition.instances[0].end();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Microphone access is blocked.');
    expect(fetch).not.toHaveBeenCalled();
    await userEvent.type(screen.getByRole('textbox'), 'Score?{Enter}');
    expect(await screen.findByTestId('answer')).toBeInTheDocument();
  });

  it('reads answers aloud when the toggle is on, and remembers it', async () => {
    const { synth } = withVoice();
    answers('Hawks need 12 from 8.');
    render();
    const toggle = screen.getByRole('checkbox', { name: 'Read answers aloud' });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    expect(localStorage.getItem('krikbuzz:speakAnswers')).toBe('on');
    await userEvent.type(screen.getByRole('textbox'), 'What do they need?{Enter}');
    await screen.findByTestId('answer');
    expect(synth.speechSynthesis.speak).toHaveBeenCalledTimes(1);
    expect(synth.speechSynthesis.speak.mock.calls[0][0].text).toBe('Hawks need 12 from 8.');
  });

  it('stays silent with the toggle off', async () => {
    const { synth } = withVoice();
    answers();
    render();
    await userEvent.type(screen.getByRole('textbox'), 'Score?{Enter}');
    await screen.findByTestId('answer');
    expect(synth.speechSynthesis.speak).not.toHaveBeenCalled();
  });

  it('falls back to typing when the browser has no speech support', async () => {
    vi.stubGlobal('SpeechRecognition', undefined);
    vi.stubGlobal('webkitSpeechRecognition', undefined);
    vi.stubGlobal('speechSynthesis', undefined);
    answers();
    render();
    expect(screen.queryByRole('button', { name: 'Ask by voice' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Read answers aloud' })).toBeNull();
    expect(
      screen.getByText(/Voice questions aren.t supported in this browser/),
    ).toBeInTheDocument();
    await userEvent.type(screen.getByRole('textbox'), 'Score?{Enter}');
    expect(await screen.findByTestId('answer')).toBeInTheDocument();
  });

  it('turns the microphone off when the panel closes', async () => {
    const { Recognition, synth } = withVoice();
    const { unmount } = render();
    await userEvent.click(mic());
    unmount();
    expect(Recognition.instances[0].abort).toHaveBeenCalled();
    expect(synth.speechSynthesis.cancel).toHaveBeenCalled();
  });
});
