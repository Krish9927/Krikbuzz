import { expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { HomeStage } from './HomeStage.jsx';

it('repeats the video with the score on its board', () => {
  render(<HomeStage>86/7</HomeStage>);
  expect(screen.getByTestId('home-video')).toHaveAttribute('loop');
  expect(screen.getByText('86/7')).toHaveClass('home-board');
});

it('uses a still picture when the video cannot play', () => {
  const { container } = render(<HomeStage>86/7</HomeStage>);
  fireEvent.error(screen.getByTestId('home-video'));
  expect(container.querySelector('img.home-video')).toBeInTheDocument();
  expect(screen.getByText('86/7')).toBeInTheDocument();
});
