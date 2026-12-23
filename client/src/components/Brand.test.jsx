import { describe, it, expect } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { Brand, HeaderShow, useCollision } from './Brand.jsx';
import { INTRO_DONE } from './KrikbuzzIntro.jsx';

function Demo() {
  const [run, play] = useCollision();
  return (
    <>
      <Brand onPlay={play} />
      <HeaderShow run={run} onPlay={play} />
    </>
  );
}

const stage = () => document.querySelector('.header-show .brand-play');

describe('header collision', () => {
  it('replays after the intro, and on a click of the stumps or of the name in the middle', async () => {
    render(
      <MemoryRouter>
        <Demo />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Krikbuzz Live' });
    expect(stage().querySelectorAll('.brand-ball')).toHaveLength(2);

    const first = stage();
    act(() => window.dispatchEvent(new Event(INTRO_DONE)));
    const second = stage();
    expect(second).not.toBe(first); // a new element, so the CSS animation starts again

    await userEvent.click(link);
    const third = stage();
    expect(third).not.toBe(second);

    await userEvent.click(screen.getByRole('button', { name: /replay/i }));
    expect(stage()).not.toBe(third);
  });
});
