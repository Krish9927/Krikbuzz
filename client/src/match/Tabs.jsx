import { useRef } from 'react';

/**
 * ARIA tabs (WAI-ARIA Authoring Practices, automatic activation): one tab stop, Left/Right move
 * and select (wrapping), Home/End jump to the first/last. Every panel stays mounted (hidden when
 * not selected), so typed text and scroll position survive switching tabs.
 *
 * tabs: [{ id, label, panel }]
 */
export function Tabs({ label, tabs, selected, onSelect, idPrefix = 'tab' }) {
  const refs = useRef({});

  const onKeyDown = (event) => {
    const index = tabs.findIndex((t) => t.id === selected);
    const last = tabs.length - 1;
    const next = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onSelect(tabs[next].id);
    refs.current[tabs[next].id]?.focus();
  };

  return (
    <div className="tabs">
      <div role="tablist" aria-label={label} className="tablist" onKeyDown={onKeyDown}>
        {tabs.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[t.id] = el;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-${t.id}`}
            aria-selected={t.id === selected}
            aria-controls={`${idPrefix}-${t.id}-panel`}
            tabIndex={t.id === selected ? 0 : -1}
            className="tab"
            onClick={() => onSelect(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tabs.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`${idPrefix}-${t.id}-panel`}
          aria-labelledby={`${idPrefix}-${t.id}`}
          tabIndex={0}
          hidden={t.id !== selected}
          className="tabpanel"
        >
          {t.panel}
        </div>
      ))}
    </div>
  );
}
