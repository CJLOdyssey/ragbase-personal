import { describe, expect, it } from 'vitest';
import { estimateCostFromPrice, hasConfiguredPrice, UNPRICED_MODEL } from '@/lib/model/pricing';
import { formatPriceInput, parsePriceInputs } from '@/lib/ui/ai_services';

describe('model unit price', () => {
  it('treats the zero price as "not configured" instead of free', () => {
    expect(hasConfiguredPrice(UNPRICED_MODEL)).toBe(false);
    expect(hasConfiguredPrice({ inputPerMillion: 2, outputPerMillion: 0 })).toBe(true);
  });

  it('accepts an explicit zero price as a free model once the operator confirmed it', () => {
    // 免费额度模型：单价 0 且标记为已定价，不能被用量页当成「没填单价」。
    expect(
      hasConfiguredPrice({ inputPerMillion: 0, outputPerMillion: 0, priceConfigured: true }),
    ).toBe(true);
    expect(
      hasConfiguredPrice({ inputPerMillion: 0, outputPerMillion: 0, priceConfigured: false }),
    ).toBe(false);
    expect(
      estimateCostFromPrice(
        { inputPerMillion: 0, outputPerMillion: 0, priceConfigured: true },
        {
          prompt_tokens: 1_000_000,
          completion_tokens: 1_000_000,
          reasoning_tokens: 0,
        },
      ),
    ).toBe('0.000000');
  });

  it('bills prompt tokens at the input rate and output+reasoning at the output rate', () => {
    const cost = estimateCostFromPrice(
      { inputPerMillion: 2, outputPerMillion: 8 },
      { prompt_tokens: 1_000_000, completion_tokens: 500_000, reasoning_tokens: 500_000 },
    );
    // 2 * 1 + 8 * (0.5 + 0.5) = 10
    expect(cost).toBe('10.000000');
  });

  it('saturates malformed token counts at zero', () => {
    const cost = estimateCostFromPrice(
      { inputPerMillion: 2, outputPerMillion: 8 },
      { prompt_tokens: -5, completion_tokens: Number.NaN, reasoning_tokens: -1 },
    );
    expect(cost).toBe('0.000000');
  });

  it('returns a 6-decimal numeric string for numeric(12,6)', () => {
    const cost = estimateCostFromPrice(
      { inputPerMillion: 0.5, outputPerMillion: 1 },
      { prompt_tokens: 1234, completion_tokens: 567, reasoning_tokens: 0 },
    );
    expect(cost).toMatch(/^\d+\.\d{6}$/);
    expect(Number(cost)).toBeCloseTo(0.001184, 6);
  });
});

describe('price inputs in the model editor', () => {
  it('formats zero as an empty field so the placeholder stays visible', () => {
    expect(formatPriceInput(0)).toBe('');
    expect(formatPriceInput(null)).toBe('');
    expect(formatPriceInput('2.5')).toBe('2.5');
    expect(formatPriceInput(8)).toBe('8');
  });

  it('parses blanks as 0 and keeps valid decimals', () => {
    expect(parsePriceInputs('', '')).toEqual({ ok: true, input: 0, output: 0 });
    expect(parsePriceInputs('2', '8')).toEqual({ ok: true, input: 2, output: 8 });
    expect(parsePriceInputs('0.15', ' 1 ')).toEqual({ ok: true, input: 0.15, output: 1 });
  });

  it('rejects negative, non-numeric and out-of-range values', () => {
    expect(parsePriceInputs('-1', '')).toMatchObject({ ok: false });
    expect(parsePriceInputs('abc', '')).toMatchObject({ ok: false });
    expect(parsePriceInputs('2', '1e9')).toMatchObject({ ok: false });
  });
});
