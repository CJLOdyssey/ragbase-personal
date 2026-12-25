import type { ChatUsage } from './chat_client';

/**
 * Unit price for one model, expressed in CNY per 1M tokens.
 *
 * A price of 0 with `priceConfigured` false means "not configured": usage accounting
 * must never invent a vendor price, so an unpriced model records cost 0 and the usage
 * report tells the operator which models still need a price instead of a fake amount.
 * The same 0 with `priceConfigured` true means a genuinely free model (free quota),
 * which is priced at zero and must not be reported as missing configuration.
 */
export interface ModelUnitPrice {
  inputPerMillion: number;
  outputPerMillion: number;
  /** 操作者是否显式确认过单价；真值为「已定价」，此时 0 代表免费额度。 */
  priceConfigured?: boolean;
}

export const UNPRICED_MODEL: ModelUnitPrice = { inputPerMillion: 0, outputPerMillion: 0 };

/** True when the operator has supplied a rate, including an explicit zero (free). */
export function hasConfiguredPrice(price: ModelUnitPrice): boolean {
  return price.priceConfigured === true || price.inputPerMillion > 0 || price.outputPerMillion > 0;
}

/**
 * Estimates the cost of one call as a fixed 6-decimal numeric string.
 *
 * Prompt tokens are billed at the input rate, completion and reasoning tokens at
 * the output rate. Negative or non-finite inputs saturate at 0 so a malformed
 * upstream payload can never produce a negative cost row.
 */
export function estimateCostFromPrice(price: ModelUnitPrice, usage: ChatUsage): string {
  const promptTokens = Math.max(0, usage.prompt_tokens || 0);
  const outputTokens = Math.max(0, (usage.completion_tokens || 0) + (usage.reasoning_tokens || 0));
  const total =
    (promptTokens / 1_000_000) * Math.max(0, price.inputPerMillion) +
    (outputTokens / 1_000_000) * Math.max(0, price.outputPerMillion);
  const safe = Number.isFinite(total) ? Math.max(0, total) : 0;
  return safe.toFixed(6);
}
