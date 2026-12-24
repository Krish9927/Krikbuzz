import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { InningsSummaries, InningsSummaryCard } from './InningsSummaryCard.jsx';

const summary = (innings, extra = {}) => ({
  id: `s${innings}`,
  matchId: 'demo',
  cycle: 1,
  innings,
  battingTeam: innings === 1 ? 'Harbour Hawks' : 'Desert Falcons',
  runs: 14,
  wickets: 1,
  overs: '1.0',
  highlights: [`Innings ${innings} one.`, 'Same.', 'Same.'],
  source: 'llm',
  createdAt: '2026-12-22T10:00:00.000Z',
  ...extra,
});

describe('InningsSummaryCard', () => {
  it('shows the innings total and the three highlights in order', () => {
    render(<InningsSummaryCard summary={summary(1)} />);
    const card = screen.getByRole('region', { name: /Innings 1 summary/ });
    expect(card).toHaveTextContent('Harbour Hawks 14/1 (1.0 ov)');
    expect(
      within(card)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Innings 1 one.', 'Same.', 'Same.']);
    expect(card).toHaveTextContent('Written by AI from the match stats');
  });

  it('says when the highlights come from the template', () => {
    render(<InningsSummaryCard summary={summary(1, { source: 'template' })} />);
    expect(screen.getByText('From the match stats')).toBeInTheDocument();
  });

  it('lists the latest innings first, and nothing without summaries', () => {
    const { container, rerender } = render(<InningsSummaries summaries={[]} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<InningsSummaries summaries={[summary(1), summary(2)]} />);
    expect(screen.getAllByRole('heading').map((h) => h.textContent)).toEqual([
      expect.stringMatching(/^Innings 2 summary/),
      expect.stringMatching(/^Innings 1 summary/),
    ]);
  });
});
