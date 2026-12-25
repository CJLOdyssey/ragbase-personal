'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { Icon } from '@/components/icons';

import {
  TOAST_DURATION_MS,
  TOAST_MAX_VISIBLE,
  toastAria,
  toastDedupeKey,
} from '@/lib/ui/toast_policy';
import type { ToastTone } from '@/lib/ui/toast_policy';

export type { ToastTone } from '@/lib/ui/toast_policy';

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  showToast: (message: string, tone?: ToastTone) => void;
}

interface ToastTimerEntry {
  timer: ReturnType<typeof setTimeout> | null;
  startedAt: number;
  remainingMs: number;
  paused: boolean;
}

const ToastContext = createContext<ToastContextValue | null>(null);

function toneIcon(tone: ToastTone): 'check' | 'alert-circle' | 'alert-triangle' | 'info' {
  if (tone === 'success') return 'check';
  if (tone === 'error') return 'alert-circle';
  if (tone === 'warning') return 'alert-triangle';
  return 'info';
}

/**
 * Provides one bottom-centered toast region with four semantic levels,
 * accessible live regions, manual dismissal, deduplication and paused timing.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ToastTimerEntry>());
  const keyToId = useRef(new Map<string, number>());
  const idToKey = useRef(new Map<number, string>());

  const clearTimer = useCallback((id: number) => {
    const entry = timers.current.get(id);
    if (entry?.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
  }, []);

  const removeToast = useCallback(
    (id: number) => {
      clearTimer(id);
      timers.current.delete(id);
      const key = idToKey.current.get(id);
      if (key) keyToId.current.delete(key);
      idToKey.current.delete(id);
      setToasts((items) => items.filter((item) => item.id !== id));
    },
    [clearTimer],
  );

  const armTimer = useCallback(
    (id: number, entry: ToastTimerEntry) => {
      if (entry.paused || entry.remainingMs <= 0) return;
      entry.startedAt = Date.now();
      entry.timer = setTimeout(() => removeToast(id), entry.remainingMs);
    },
    [removeToast],
  );

  const pauseToast = useCallback((id: number) => {
    const entry = timers.current.get(id);
    if (!entry || entry.paused) return;
    entry.paused = true;
    if (entry.timer) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.remainingMs = Math.max(0, entry.remainingMs - (Date.now() - entry.startedAt));
  }, []);

  const resumeToast = useCallback(
    (id: number) => {
      const entry = timers.current.get(id);
      if (!entry || !entry.paused) return;
      entry.paused = false;
      armTimer(id, entry);
    },
    [armTimer],
  );

  const showToast = useCallback(
    (message: string, tone: ToastTone = 'info') => {
      const trimmed = message.trim();
      if (!trimmed) return;
      const key = toastDedupeKey(trimmed, tone);
      const existingId = keyToId.current.get(key);
      if (existingId !== undefined) {
        const entry = timers.current.get(existingId);
        if (entry) {
          clearTimer(existingId);
          entry.remainingMs = TOAST_DURATION_MS[tone];
          entry.paused = false;
          armTimer(existingId, entry);
        }
        setToasts((items) =>
          items.map((item) => (item.id === existingId ? { ...item, message: trimmed } : item)),
        );
        return;
      }
      const id = nextId.current;
      nextId.current += 1;
      keyToId.current.set(key, id);
      idToKey.current.set(id, key);
      setToasts((items) => {
        const next = [...items, { id, message: trimmed, tone }];
        while (next.length > TOAST_MAX_VISIBLE) {
          const dropped = next.shift();
          if (dropped) {
            clearTimer(dropped.id);
            timers.current.delete(dropped.id);
            const droppedKey = idToKey.current.get(dropped.id);
            if (droppedKey) keyToId.current.delete(droppedKey);
            idToKey.current.delete(dropped.id);
          }
        }
        return next;
      });
      const entry: ToastTimerEntry = {
        timer: null,
        startedAt: Date.now(),
        remainingMs: TOAST_DURATION_MS[tone],
        paused: false,
      };
      timers.current.set(id, entry);
      armTimer(id, entry);
    },
    [armTimer, clearTimer],
  );

  useEffect(() => {
    const activeTimers = timers.current;
    return () => {
      for (const entry of activeTimers.values()) {
        if (entry.timer) clearTimeout(entry.timer);
      }
      activeTimers.clear();
    };
  }, []);

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-wrap">
        {toasts.map((toast) => {
          const { role, live } = toastAria(toast.tone);
          return (
            <div
              key={toast.id}
              className={`toast ${toast.tone}`}
              role={role}
              aria-live={live}
              aria-atomic="true"
              data-toast-tone={toast.tone}
              onMouseEnter={() => pauseToast(toast.id)}
              onMouseLeave={() => resumeToast(toast.id)}
              onFocus={() => pauseToast(toast.id)}
              onBlur={() => resumeToast(toast.id)}
            >
              <Icon name={toneIcon(toast.tone)} size={15} />
              <span className="toast-message">{toast.message}</span>
              <button
                type="button"
                className="toast-close"
                aria-label="关闭提示"
                onClick={() => removeToast(toast.id)}
              >
                <Icon name="x" size={13} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

/** Returns the app-wide toast dispatcher; throws when used outside provider. */
export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return context;
}
