import { and, asc, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { modelServices, models, usageEvents } from '@/lib/db/schema';
import { getLogger } from '@/lib/logger';
import { estimateCostFromPrice, UNPRICED_MODEL, type ModelUnitPrice } from '@/lib/model/pricing';

/** Operations that produce a usage row; mirrors the DB check constraint. */
export type UsageOperation = 'chat' | 'embedding' | 'connection_test';

export interface UsageRecordInput {
  userId: string;
  providerKey: string;
  modelName: string;
  operation: UsageOperation;
  status: 'success' | 'failed';
  promptTokens?: number;
  completionTokens?: number;
  reasoningTokens?: number;
  /** 提示词缓存命中 token；null/undefined 表示上游未返回，入库为 NULL。 */
  cachedTokens?: number | null;
  latencyMs?: number | null;
  requestId?: string | null;
}

function nonNegativeInt(value: number | undefined): number {
  if (!Number.isFinite(value ?? 0)) {
    return 0;
  }
  return Math.max(0, Math.round(value ?? 0));
}

/**
 * Resolves the operator-configured unit price for a model.
 *
 * The price lives on the model row (set in the model editor) so cost accounting
 * stays user-editable instead of relying on a hardcoded vendor table. When no
 * row matches, the caller receives the "unpriced" sentinel and cost stays 0.
 */
export async function resolveModelUnitPrice(
  userId: string,
  providerKey: string,
  modelName: string,
): Promise<ModelUnitPrice> {
  const [row] = await getDb()
    .select({
      inputPrice: models.inputPricePerMillion,
      outputPrice: models.outputPricePerMillion,
      priceConfigured: models.priceConfigured,
    })
    .from(models)
    .innerJoin(
      modelServices,
      and(eq(models.serviceId, modelServices.id), eq(modelServices.userId, models.userId)),
    )
    .where(
      and(
        eq(models.userId, userId),
        eq(models.name, modelName),
        eq(modelServices.providerKey, providerKey),
        isNull(models.deletedAt),
        isNull(modelServices.deletedAt),
      ),
    )
    .orderBy(asc(models.createdAt))
    .limit(1);
  if (!row) {
    return UNPRICED_MODEL;
  }
  const inputPerMillion = Number(row.inputPrice ?? 0);
  const outputPerMillion = Number(row.outputPrice ?? 0);
  return {
    inputPerMillion: Number.isFinite(inputPerMillion) ? Math.max(0, inputPerMillion) : 0,
    outputPerMillion: Number.isFinite(outputPerMillion) ? Math.max(0, outputPerMillion) : 0,
    priceConfigured: row.priceConfigured === true,
  };
}

/**
 * Writes one usage row. Accounting is best-effort: a failed insert must never
 * break the chat, embedding or connection-test flow that produced the usage.
 */
export async function recordUsageEvent(input: UsageRecordInput): Promise<void> {
  try {
    const price = await resolveModelUnitPrice(input.userId, input.providerKey, input.modelName);
    const promptTokens = nonNegativeInt(input.promptTokens);
    const completionTokens = nonNegativeInt(input.completionTokens);
    const reasoningTokens = nonNegativeInt(input.reasoningTokens);
    const estimatedCost = estimateCostFromPrice(price, {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      reasoning_tokens: reasoningTokens,
    });
    await getDb()
      .insert(usageEvents)
      .values({
        userId: input.userId,
        providerKey: input.providerKey,
        modelName: input.modelName,
        operation: input.operation,
        status: input.status,
        promptTokens,
        completionTokens,
        reasoningTokens,
        cachedTokens:
          input.cachedTokens === null || input.cachedTokens === undefined
            ? null
            : nonNegativeInt(input.cachedTokens),
        estimatedCost,
        currency: 'CNY',
        latencyMs:
          input.latencyMs === null || input.latencyMs === undefined
            ? null
            : Math.max(0, Math.round(input.latencyMs)),
        requestId: input.requestId ?? null,
      });
  } catch (error) {
    getLogger().warn({
      event: 'usage.record_failed',
      msg: 'usage event insert failed',
      operation: input.operation,
      model_name: input.modelName,
      provider_key: input.providerKey,
      error: error instanceof Error ? error.message : 'unknown',
    });
  }
}
