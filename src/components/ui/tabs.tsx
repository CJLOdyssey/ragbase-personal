'use client';

import { useId, useRef } from 'react';

export interface TabItem {
  id: string;
  label: string;
}

export interface TabsProps {
  tabs: readonly TabItem[];
  activeId: string;
  onChange: (id: string) => void;
  ariaLabel: string;
  idPrefix?: string;
}

/** Accessible tablist with arrow-key navigation. */
export function Tabs({ tabs, activeId, onChange, ariaLabel, idPrefix }: TabsProps) {
  const generatedId = useId();
  const prefix = idPrefix ?? generatedId;
  const listRef = useRef<HTMLDivElement>(null);

  return (
    <div className="ui-tabs" role="tablist" aria-label={ariaLabel} ref={listRef}>
      {tabs.map((tab, index) => {
        const selected = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={`${prefix}-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`${prefix}-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            className={`ui-tab${selected ? ' active' : ''}`}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => {
              if (
                event.key !== 'ArrowLeft' &&
                event.key !== 'ArrowRight' &&
                event.key !== 'Home' &&
                event.key !== 'End'
              ) {
                return;
              }
              event.preventDefault();
              let nextIndex = index;
              if (event.key === 'ArrowRight') {
                nextIndex = (index + 1) % tabs.length;
              } else if (event.key === 'ArrowLeft') {
                nextIndex = (index - 1 + tabs.length) % tabs.length;
              } else if (event.key === 'Home') {
                nextIndex = 0;
              } else {
                nextIndex = tabs.length - 1;
              }
              const next = tabs[nextIndex];
              if (next) {
                onChange(next.id);
                listRef.current
                  ?.querySelector<HTMLButtonElement>(`#${CSS.escape(`${prefix}-tab-${next.id}`)}`)
                  ?.focus();
              }
            }}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );
}
