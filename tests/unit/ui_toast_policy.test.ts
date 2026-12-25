import { describe, expect, it } from 'vitest';
import {
  TOAST_DURATION_MS,
  TOAST_MAX_VISIBLE,
  toastAria,
  toastDedupeKey,
} from '@/lib/ui/toast_policy';

describe('toast semantic policy', () => {
  it('defines four semantic tones with longer reading time for errors', () => {
    expect(Object.keys(TOAST_DURATION_MS).sort()).toEqual(['error', 'info', 'success', 'warning']);
    expect(TOAST_DURATION_MS.success).toBe(4000);
    expect(TOAST_DURATION_MS.info).toBe(4000);
    expect(TOAST_DURATION_MS.warning).toBe(6000);
    expect(TOAST_DURATION_MS.error).toBeGreaterThanOrEqual(8000);
    expect(TOAST_MAX_VISIBLE).toBe(3);
  });

  it('uses assertive alerts only for errors and polite status for the rest', () => {
    expect(toastAria('error')).toEqual({ role: 'alert', live: 'assertive' });
    expect(toastAria('warning')).toEqual({ role: 'status', live: 'polite' });
    expect(toastAria('success')).toEqual({ role: 'status', live: 'polite' });
    expect(toastAria('info')).toEqual({ role: 'status', live: 'polite' });
  });

  it('deduplicates identical user-facing messages by semantic level', () => {
    const first = '创建对话失败，请稍后重试';
    const second = '创建对话失败，请稍后重试';
    expect(toastDedupeKey(first, 'error')).toBe(toastDedupeKey(second, 'error'));
    expect(toastDedupeKey(first, 'error')).not.toBe(toastDedupeKey(first, 'warning'));
  });
});
