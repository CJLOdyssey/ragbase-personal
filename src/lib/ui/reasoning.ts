import type { ReasoningEffort } from '@/lib/model/validation';

/**
 * Reasoning effort exposed in the composer.
 *
 * Providers receive this as the OpenAI-compatible `reasoning_effort` field, whose
 * wire domain is low / medium / high. The UI shows exactly those three so every
 * option a user can pick has a real effect; extra tiers with no wire representation
 * are deliberately not displayed.
 */
export const REASONING_EFFORT_OPTIONS: ReadonlyArray<{
  value: ReasoningEffort;
  label: string;
  hint: string;
}> = [
  { value: 'low', label: '低', hint: '更快，思考更少' },
  { value: 'medium', label: '中', hint: '速度与深度均衡' },
  { value: 'high', label: '高', hint: '更慢，思考更充分' },
];

/** Default tier before the user picks anything; matches the provider default. */
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'high';

/** Where the preference lives so it survives reloads without a DB round-trip. */
export const REASONING_EFFORT_STORAGE_KEY = 'ragbase.reasoning_effort';

/** Chinese label for a tier; unknown values fall back to the default tier. */
export function reasoningEffortLabel(value: ReasoningEffort): string {
  return (
    REASONING_EFFORT_OPTIONS.find((option) => option.value === value)?.label ??
    REASONING_EFFORT_OPTIONS[REASONING_EFFORT_OPTIONS.length - 1]!.label
  );
}

/** Parses a stored/queried value, returning the default tier for anything unknown. */
export function parseReasoningEffort(raw: string | null | undefined): ReasoningEffort {
  if (!raw) {
    return DEFAULT_REASONING_EFFORT;
  }
  const match = REASONING_EFFORT_OPTIONS.find((option) => option.value === raw.trim());
  return match ? match.value : DEFAULT_REASONING_EFFORT;
}

/** Reads the persisted preference; safe when storage is unavailable (SSR, private mode). */
export function readStoredReasoningEffort(): ReasoningEffort {
  if (typeof window === 'undefined') {
    return DEFAULT_REASONING_EFFORT;
  }
  try {
    return parseReasoningEffort(window.localStorage.getItem(REASONING_EFFORT_STORAGE_KEY));
  } catch {
    return DEFAULT_REASONING_EFFORT;
  }
}

/** Persists the preference; failures are ignored because it is only a convenience. */
export function storeReasoningEffort(value: ReasoningEffort): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(REASONING_EFFORT_STORAGE_KEY, value);
  } catch {
    /* storage can be blocked; the in-memory value still drives this session */
  }
}
