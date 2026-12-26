import { toWireReasoningEffort, type ReasoningEffort } from '@/lib/model/validation';

export { toWireReasoningEffort };

/**
 * Reasoning effort exposed in the composer: the five-tier scale users already know
 * from 豆包 (低 / 中 / 高 / 极高 / 最高).
 *
 * The chosen tier is persisted as-is; when the request goes out,
 * `toWireReasoningEffort` maps the two extended tiers onto `high`, because the
 * OpenAI-compatible wire field only accepts low / medium / high.
 */
export const REASONING_EFFORT_OPTIONS: ReadonlyArray<{
  value: ReasoningEffort;
  label: string;
  hint: string;
}> = [
  { value: 'low', label: '低', hint: '更快，思考更少' },
  { value: 'medium', label: '中', hint: '速度与深度均衡' },
  { value: 'high', label: '高', hint: '更慢，思考更充分' },
  { value: 'xhigh', label: '极高', hint: '当前服务商按「高」发送' },
  { value: 'max', label: '最高', hint: '当前服务商按「高」发送' },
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
