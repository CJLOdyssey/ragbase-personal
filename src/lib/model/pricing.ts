import type { ChatUsage } from './chat_client';

export interface ModelPrice {
  inputPerMillion: number;
  outputPerMillion: number;
  reasoningPerMillion: number;
  currency: 'CNY';
}

interface PricingContext {
  providerKey: string;
  modelName: string;
}

const MODEL_PRICE_TABLE: Record<string, ModelPrice> = {
  'DeepSeek-V4.1-Flash': {
    inputPerMillion: 0,
    outputPerMillion: 0,
    reasoningPerMillion: 0,
    currency: 'CNY',
  },
  'Xing4.1-Preview': {
    inputPerMillion: 0,
    outputPerMillion: 0,
    reasoningPerMillion: 0,
    currency: 'CNY',
  },
};

/**
 * Returns the configured unit price for a chat model. Prices remain centralized
 * here so usage accounting never spreads vendor-specific constants across code.
 * Models without a verified price entry estimate zero instead of inventing one.
 */
export function lookupModelPrice(context: PricingContext): ModelPrice {
  return (
    MODEL_PRICE_TABLE[context.modelName] ??
    MODEL_PRICE_TABLE[`${context.providerKey}:${context.modelName}`] ?? {
      inputPerMillion: 0,
      outputPerMillion: 0,
      reasoningPerMillion: 0,
      currency: 'CNY',
    }
  );
}

/** Formats estimated cost as a non-negative numeric string for numeric(12,6). */
export function estimateChatCost(context: PricingContext, usage: ChatUsage): string {
  const price = lookupModelPrice(context);
  const promptCost = (usage.prompt_tokens / 1_000_000) * price.inputPerMillion;
  const completionCost = (usage.completion_tokens / 1_000_000) * price.outputPerMillion;
  const reasoningCost = (usage.reasoning_tokens / 1_000_000) * price.reasoningPerMillion;
  const total = Math.max(0, promptCost + completionCost + reasoningCost);
  return total.toFixed(6);
}
