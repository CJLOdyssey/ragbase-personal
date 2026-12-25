export type ToastTone = 'success' | 'warning' | 'error' | 'info';

/** Visible toasts at once; older entries are dropped before the limit is exceeded. */
export const TOAST_MAX_VISIBLE = 3;

/** Base auto-dismiss durations per semantic level. */
export const TOAST_DURATION_MS: Record<ToastTone, number> = {
  success: 4000,
  info: 4000,
  warning: 6000,
  error: 8000,
};

/** Deduplicates identical user-facing messages within the same semantic level. */
export function toastDedupeKey(message: string, tone: ToastTone): string {
  return `${tone}:${message.trim()}`;
}

/** Maps each tone to its ARIA live-region semantics. */
export function toastAria(tone: ToastTone): {
  role: 'alert' | 'status';
  live: 'assertive' | 'polite';
} {
  return tone === 'error'
    ? { role: 'alert', live: 'assertive' }
    : { role: 'status', live: 'polite' };
}
