import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThisOver } from './MatchCentre.jsx';
import { delivery } from '../test/cricket.js';

describe('ThisOver', () => {
  it('notes the break once the 6th legal ball is bowled', () => {
    const five = [1, 2, 3, 4, 5].map((n) => delivery(n));
    const { rerender } = render(<ThisOver balls={five} />);
    expect(screen.queryByTestId('over-break')).toBeNull();

    rerender(<ThisOver balls={[...five, delivery(6)]} />);
    expect(screen.getByTestId('over-break')).toHaveTextContent('End of over 1');
  });
});
