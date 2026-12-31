import 'server-only';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { models, modelServices } from '@/lib/db/schema';
import {
  buildModelNotConfiguredError,
  resolveModelById,
  type ResolvedModelConfig,
} from './service';
import type { ModelType } from './validation';

/**
 * Deterministically picks the first enabled model of the requested type under
 * the earliest active model service. Service order is (created_at, id) and
 * model order within a service is (created_at, id), so selection never depends
 * on database scan order or map iteration.
 */
export async function findAutoSelectedModelId(
  userId: string,
  modelType: ModelType,
): Promise<string | null> {
  const [row] = await getDb()
    .select({ id: models.id })
    .from(models)
    .innerJoin(
      modelServices,
      and(eq(models.serviceId, modelServices.id), eq(models.userId, modelServices.userId)),
    )
    .where(
      and(
        eq(models.userId, userId),
        eq(models.modelType, modelType),
        eq(models.enabled, true),
        isNull(models.deletedAt),
        eq(modelServices.status, 'active'),
        isNull(modelServices.deletedAt),
      ),
    )
    .orderBy(
      asc(modelServices.createdAt),
      asc(modelServices.id),
      asc(models.createdAt),
      asc(models.id),
    )
    .limit(1);
  return row?.id ?? null;
}

export async function findAutoSelectedModel(
  userId: string,
  modelType: ModelType,
): Promise<ResolvedModelConfig | null> {
  const id = await findAutoSelectedModelId(userId, modelType);
  if (!id) {
    return null;
  }
  return resolveModelById(userId, id, modelType);
}

/** Picks the auto-selected model or throws a 503 with model-service guidance. */
export async function resolveAutoSelectedModel(
  userId: string,
  modelType: ModelType,
): Promise<ResolvedModelConfig> {
  const model = await findAutoSelectedModel(userId, modelType);
  if (!model) {
    throw buildModelNotConfiguredError(modelType);
  }
  return model;
}

/**
 * Resolves the retrieval rerank model. An explicit id must reference an enabled
 * rerank model; an empty id falls back to the first enabled rerank model in
 * model-service order. Returns null when no rerank model is available, which
 * means rerank must stay disabled.
 */
export async function resolveRerankModel(
  userId: string,
  rerankModelId?: string | null,
): Promise<ResolvedModelConfig | null> {
  if (rerankModelId) {
    return resolveModelById(userId, rerankModelId, 'rerank');
  }
  return findAutoSelectedModel(userId, 'rerank');
}
