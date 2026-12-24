import { HeaderIcon } from './HeaderIcon.jsx';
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
      <HeaderIcon name={on ? 'sound' : 'mute'} />
      <span className="alert-label">Sound {on ? 'on' : 'off'}</span>
    </button>
  );
}
