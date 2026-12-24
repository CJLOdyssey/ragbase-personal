'use client';

import { useSyncExternalStore } from 'react';
import { Icon } from '@/components/icons';

const KEY_PREFIX = 'ragbase_auth_announcement_dismissed:';

function subscribe(listener: () => void): () => void {
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

/** Site announcement bar with session-scoped dismissal (same behavior as before). */
export function AuthAnnouncement({ announcement }: { announcement: string }) {
  const key = `${KEY_PREFIX}${announcement}`;
  const dismissed = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return window.sessionStorage.getItem(key) === '1';
      } catch {
        return false;
      }
    },
    () => false,
  );
  if (!announcement || dismissed) {
    return null;
  }
  return (
    <div className="announcement-bar" role="status">
      <Icon name="info" size={15} />
      <p>{announcement}</p>
      <button
        type="button"
        className="announcement-dismiss"
        aria-label="关闭公告"
        onClick={() => {
          try {
            window.sessionStorage.setItem(key, '1');
          } catch {
            // Ignore storage failures; dismissal is best-effort.
          }
          window.dispatchEvent(new Event('storage'));
        }}
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}
