'use client';

import { useEffect, useId, useRef } from 'react';
import type { IconName } from '@/components/icons';
import { Icon } from '@/components/icons';

export interface MenuEntry {
  id: string;
  label: string;
  icon?: IconName;
  href?: string;
  danger?: boolean;
  dividerBefore?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
}

export interface DropdownMenuProps {
  open: boolean;
  items: readonly MenuEntry[];
  onClose: () => void;
  onNavigate: (href: string) => void;
  className?: string;
  label: string;
}

/** Keyboard-operable dropdown menu used by the sidebar account area. */
export function DropdownMenu({
  open,
  items,
  onClose,
  onNavigate,
  className,
  label,
}: DropdownMenuProps) {
  const menuId = useId();
  const menuRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const menu = menuRef.current;
    const first = menu?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus();

    const handlePointer = (event: MouseEvent) => {
      if (menu && !menu.contains(event.target as Node)) {
        onCloseRef.current();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (!menu) {
        return;
      }
      const entries = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
      const current = entries.indexOf(document.activeElement as HTMLElement);
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        entries[(current + 1) % entries.length]?.focus();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        entries[(current - 1 + entries.length) % entries.length]?.focus();
      } else if (event.key === 'Home') {
        event.preventDefault();
        entries[0]?.focus();
      } else if (event.key === 'End') {
        event.preventDefault();
        entries[entries.length - 1]?.focus();
      }
    };

    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (!open) {
    return null;
  }

  return (
    <div
      ref={menuRef}
      className={`context-menu ${className ?? ''}`}
      role="menu"
      id={menuId}
      aria-label={label}
    >
      {items.map((item) => (
        <div key={item.id}>
          {item.dividerBefore ? <div className="menu-divider" role="separator" /> : null}
          <button
            type="button"
            role="menuitem"
            className={`menu-item${item.danger ? ' danger' : ''}`}
            disabled={item.disabled}
            aria-busy={item.disabled || undefined}
            onClick={() => {
              if (item.disabled) {
                return;
              }
              onClose();
              if (item.href) {
                onNavigate(item.href);
              } else {
                item.onSelect?.();
              }
            }}
          >
            {item.icon ? <Icon name={item.icon} size={15} /> : null}
            <span>{item.label}</span>
          </button>
        </div>
      ))}
    </div>
  );
}
