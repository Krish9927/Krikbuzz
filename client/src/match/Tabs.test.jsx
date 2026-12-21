import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Tabs } from './Tabs.jsx';

function Harness() {
  const [selected, setSelected] = useState('a');
  const tabs = ['a', 'b', 'c'].map((id) => ({
    id,
    label: id.toUpperCase(),
    panel: <p>Panel {id}</p>,
  }));
  return <Tabs label="Demo" tabs={tabs} selected={selected} onSelect={setSelected} />;
}

const tab = (name) => screen.getByRole('tab', { name });

describe('Tabs', () => {
  it('has tablist, tabs and panels wired with ARIA, one tab stop', () => {
    render(<Harness />);
    expect(screen.getByRole('tablist', { name: 'Demo' })).toBeInTheDocument();
    expect(tab('A')).toHaveAttribute('aria-selected', 'true');
    expect(tab('A')).toHaveAttribute('tabindex', '0');
    expect(tab('B')).toHaveAttribute('tabindex', '-1');
    const panel = screen.getByRole('tabpanel', { name: 'A' });
    expect(panel).toHaveTextContent('Panel a');
    expect(tab('A')).toHaveAttribute('aria-controls', panel.id);
    expect(screen.getByText('Panel b')).not.toBeVisible(); // mounted, but hidden
  });

  it('moves with arrow keys (wrapping), Home and End, focusing the new tab', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.tab();
    expect(tab('A')).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(tab('B')).toHaveFocus();
    expect(tab('B')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Panel b')).toBeVisible();

    await user.keyboard('{ArrowRight}{ArrowRight}');
    expect(tab('A')).toHaveFocus(); // wrapped
    await user.keyboard('{ArrowLeft}');
    expect(tab('C')).toHaveFocus(); // wrapped back
    await user.keyboard('{Home}');
    expect(tab('A')).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{End}');
    expect(tab('C')).toHaveAttribute('aria-selected', 'true');
  });

  it('selects on click, and Tab moves from the tab into its panel', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(tab('C'));
    expect(screen.getByText('Panel c')).toBeVisible();
    await user.tab();
    expect(screen.getByRole('tabpanel', { name: 'C' })).toHaveFocus();
  });
});
