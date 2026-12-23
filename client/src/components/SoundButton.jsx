import { setSound, useSoundOn } from '../audio/sound.js';

/** Header button: turns the helicopter and crowd sounds on, or mutes them. */
export function SoundButton() {
  const on = useSoundOn();
  return (
    <button
      type="button"
      className="link-button sound-button"
      aria-pressed={on}
      title={on ? 'Mute the sound' : 'Turn on helicopter and crowd sounds'}
      onClick={() => setSound(!on)}
    >
      <span aria-hidden="true">{on ? '🔊' : '🔇'}</span>{' '}
      <span className="alert-label">Sound {on ? 'on' : 'off'}</span>
    </button>
  );
}
