import 'server-only';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { getDb, type Database } from '@/lib/db/client';
import { isUniqueConstraintViolation } from '@/lib/db/errors';
import {
  auditLogs,
  knowledgeBases,
  modelBindings,
  models,
  modelServiceKeys,
  modelServices,
  users,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { recordUsageEvent } from '@/lib/usage/record';
import { decryptApiKey, encryptApiKey, getApiKeyLast4 } from './encryption';
import { EMBEDDING_DIMENSION, listProviderModels, testProviderConnection } from './provider_client';
import type {
  ConnectionTestResultDto,
  CreateModelInput,
  CreateModelServiceInput,
  CreateModelServiceKeyInput,
  ModelBindingsDto,
  ModelCapabilities,
  ModelDto,
  ModelKind,
  ModelServiceDto,
  ModelServiceInterfaceType,
  ModelServiceKeyDto,
  ModelServiceStatus,
  ModelType,
  TestConnectionInput,
  UpdateModelPatch,
  UpdateModelServiceKeyPatch,
  UpdateModelServicePatch,
} from './validation';
import {
  MAX_MODELS,
  MAX_MODEL_SERVICES,
  MAX_SERVICE_KEYS,
  defaultModelKindsForType,
  MODEL_KINDS,
} from './validation';

type ModelTx = Parameters<Parameters<Database['transaction']>[0]>[0];
type ModelServiceRow = typeof modelServices.$inferSelect;
type ModelRow = typeof models.$inferSelect;
type ModelServiceKeyRow = typeof modelServiceKeys.$inferSelect;

const BINDING_KEYS = ['chat', 'embedding', 'fallback_chat'] as const;

const modelSelection = {
  id: models.id,
  userId: models.userId,
  serviceId: models.serviceId,
  name: models.name,
  modelType: models.modelType,
  modelGroup: models.modelGroup,
  displayName: models.displayName,
  modelKinds: models.modelKinds,
  contextWindow: models.contextWindow,
  maxOutputTokens: models.maxOutputTokens,
  capabilitiesJson: models.capabilitiesJson,
  enabled: models.enabled,
  inputPricePerMillion: models.inputPricePerMillion,
  outputPricePerMillion: models.outputPricePerMillion,
  priceConfigured: models.priceConfigured,
  createdAt: models.createdAt,
  updatedAt: models.updatedAt,
  deletedAt: models.deletedAt,
};

function modelServiceNotFound(): AppError {
  return new AppError({
    code: 'MODEL_SERVICE_NOT_FOUND',
    message: '模型服务商不存在或不属于当前用户',
    status: 404,
  });
}

function modelNotFound(message = '模型不存在或不属于当前用户'): AppError {
  return new AppError({
    code: 'MODEL_NOT_FOUND',
    message,
    status: 404,
  });
}

function modelConfigInvalid(message: string, details?: Record<string, unknown>): AppError {
  return new AppError({
    code: 'MODEL_CONFIG_INVALID',
    message,
    status: 400,
    details,
  });
}

function modelInUse(details?: Record<string, unknown>): AppError {
  return new AppError({
    code: 'MODEL_IN_USE',
    message: '该模型配置正被默认绑定或知识库引用，请先切换绑定或更换知识库 Embedding 模型',
    status: 409,
    details,
  });
}

function modelConfigConflict(message: string): AppError {
  return new AppError({
    code: 'CONFLICT',
    message,
    status: 409,
  });
}

function modelQuotaExceeded(resource: 'model_services' | 'models', limit: number, used: number) {
  return new AppError({
    code: 'QUOTA_EXCEEDED',
    message: resource === 'model_services' ? '模型服务商数量已达上限' : '模型数量已达上限',
    status: 409,
    details: { resource, limit, used },
  });
}

function modelNotConfigured(bindingKey: (typeof BINDING_KEYS)[number]): AppError {
  const label =
    bindingKey === 'chat' ? '对话' : bindingKey === 'embedding' ? 'Embedding' : '备用对话';
  return new AppError({
    code: 'MODEL_NOT_CONFIGURED',
    message: `尚未配置可用的${label}模型，请先在模型服务中完成配置`,
    status: 503,
  });
}

function normalizeCapabilities(value: unknown): ModelCapabilities {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return value as ModelCapabilities;
}

/** Maps a service key row to its masked public DTO (never exposes ciphertext). */
export function toModelServiceKeyDto(row: ModelServiceKeyRow): ModelServiceKeyDto {
  return {
    id: row.id,
    api_key_last4: row.apiKeyLast4,
    enabled: row.enabled,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

function normalizeCustomHeaders(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (typeof item === 'string') out[key] = item;
  }
  return out;
}

function normalizeModelKinds(value: unknown, modelType: ModelType): ModelKind[] {
  if (Array.isArray(value)) {
    const filtered = value.filter(
      (item): item is ModelKind =>
        typeof item === 'string' && (MODEL_KINDS as readonly string[]).includes(item),
    );
    if (filtered.length > 0) return Array.from(new Set(filtered));
  }
  return defaultModelKindsForType(modelType);
}

/** Maps a model service row to the public DTO; ciphertext is never exposed. */
export function toModelServiceDto(
  row: ModelServiceRow,
  keys: ModelServiceKeyRow[] = [],
): ModelServiceDto {
  return {
    id: row.id,
    provider_key: row.providerKey,
    display_name: row.displayName,
    base_url: row.baseUrl,
    interface_type: (row.interfaceType ?? 'openai') as ModelServiceInterfaceType,
    request_timeout_seconds: row.requestTimeoutSeconds ?? null,
    stream_enabled: row.streamEnabled ?? true,
    custom_headers: normalizeCustomHeaders(row.customHeaders),
    api_key_last4: row.apiKeyLast4,
    status: row.status as ModelServiceStatus,
    last_test_status: row.lastTestStatus as ModelServiceDto['last_test_status'],
    last_test_at: row.lastTestAt ? row.lastTestAt.toISOString() : null,
    last_test_error: row.lastTestError ?? null,
    keys: keys.map(toModelServiceKeyDto),
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

/** Maps a model row to the public DTO. */
export function toModelDto(row: ModelRow): ModelDto {
  const modelType = row.modelType as ModelType;
  return {
    id: row.id,
    service_id: row.serviceId,
    name: row.name,
    model_type: modelType,
    model_group: row.modelGroup ?? '',
    display_name: row.displayName ?? '',
    model_kinds: normalizeModelKinds(row.modelKinds, modelType),
    context_window: row.contextWindow ?? null,
    max_output_tokens: row.maxOutputTokens ?? null,
    enabled: row.enabled,
    capabilities: normalizeCapabilities(row.capabilitiesJson),
    input_price_per_million: Number(row.inputPricePerMillion ?? 0),
    output_price_per_million: Number(row.outputPricePerMillion ?? 0),
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

async function lockUser(tx: ModelTx, userId: string): Promise<void> {
  const [user] = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1)
    .for('update');
  if (!user) {
    throw new AppError({
      code: 'UNAUTHENTICATED',
      message: '请先登录',
      status: 401,
    });
  }
}

async function getBindingKeysForModels(
  tx: ModelTx,
  userId: string,
  modelIds: string[],
): Promise<string[]> {
  if (modelIds.length === 0) {
    return [];
  }
  const rows = await tx
    .select({ bindingKey: modelBindings.bindingKey })
    .from(modelBindings)
    .where(and(eq(modelBindings.userId, userId), inArray(modelBindings.modelId, modelIds)))
    .orderBy(asc(modelBindings.bindingKey));
  return rows.map((row) => row.bindingKey);
}

async function getKnowledgeBaseIdsReferencingModels(
  tx: ModelTx,
  userId: string,
  modelIds: string[],
): Promise<string[]> {
  if (modelIds.length === 0) {
    return [];
  }
  const rows = await tx
    .select({ id: knowledgeBases.id })
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.userId, userId),
        isNull(knowledgeBases.deletedAt),
        or(
          inArray(knowledgeBases.embeddingModelId, modelIds),
          inArray(
            sql`${knowledgeBases.settingsJson}->>'dataset_text_model_id'`,
            modelIds.map((id) => sql`${id}`),
          ),
          inArray(
            sql`${knowledgeBases.settingsJson}->>'dataset_image_model_id'`,
            modelIds.map((id) => sql`${id}`),
          ),
        ),
      ),
    )
    .orderBy(asc(knowledgeBases.id));
  return rows.map((row) => row.id);
}

async function assertModelsNotInUse(
  tx: ModelTx,
  userId: string,
  modelIds: string[],
): Promise<void> {
  const bindingKeys = await getBindingKeysForModels(tx, userId, modelIds);
  const kbIds = await getKnowledgeBaseIdsReferencingModels(tx, userId, modelIds);
  if (bindingKeys.length > 0 || kbIds.length > 0) {
    throw modelInUse({
      binding_keys: bindingKeys,
      knowledge_base_ids: kbIds,
    });
  }
}

async function selectBindings(tx: ModelTx, userId: string): Promise<ModelBindingsDto> {
  const rows = await tx
    .select({
      bindingKey: modelBindings.bindingKey,
      modelId: modelBindings.modelId,
    })
    .from(modelBindings)
    .where(eq(modelBindings.userId, userId))
    .for('share');
  const result: ModelBindingsDto = {
    chat: null,
    embedding: null,
    fallback_chat: null,
  };
  for (const row of rows) {
    if (
      row.bindingKey === 'chat' ||
      row.bindingKey === 'embedding' ||
      row.bindingKey === 'fallback_chat'
    ) {
      result[row.bindingKey] = row.modelId;
    }
  }
  return result;
}

/** Lists the current user's non-deleted model services in stable creation order. */
export async function listModelServices(userId: string): Promise<ModelServiceDto[]> {
  const db = getDb();
  const rows = await db
    .select()
    .from(modelServices)
    .where(and(eq(modelServices.userId, userId), isNull(modelServices.deletedAt)))
    .orderBy(asc(modelServices.createdAt), asc(modelServices.id));
  if (rows.length === 0) return [];
  const keyRows = await db
    .select()
    .from(modelServiceKeys)
    .where(
      and(
        eq(modelServiceKeys.userId, userId),
        inArray(
          modelServiceKeys.serviceId,
          rows.map((row) => row.id),
        ),
      ),
    )
    .orderBy(asc(modelServiceKeys.createdAt), asc(modelServiceKeys.id));
  const byService = new Map<string, ModelServiceKeyRow[]>();
  for (const key of keyRows) {
    const list = byService.get(key.serviceId);
    if (list) list.push(key);
    else byService.set(key.serviceId, [key]);
  }
  return rows.map((row) => toModelServiceDto(row, byService.get(row.id) ?? []));
}

/** Creates an encrypted model service while enforcing ownership quota and uniqueness. */
export async function createModelService(
  userId: string,
  input: CreateModelServiceInput,
  options: { ipHash: string | null },
): Promise<ModelServiceDto> {
  try {
    return await getDb().transaction(async (tx) => {
      await lockUser(tx, userId);
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(modelServices)
        .where(and(eq(modelServices.userId, userId), isNull(modelServices.deletedAt)));
      const used = Number(countRow?.count ?? 0);
      if (used >= MAX_MODEL_SERVICES) {
        throw modelQuotaExceeded('model_services', MAX_MODEL_SERVICES, used);
      }
      const hasKey = Boolean(input.api_key);
      const ciphertext = hasKey ? encryptApiKey(input.api_key as string) : '';
      const last4 = hasKey ? getApiKeyLast4(input.api_key as string) : '';
      const [created] = await tx
        .insert(modelServices)
        .values({
          userId,
          providerKey: input.provider_key,
          displayName: input.display_name,
          baseUrl: input.base_url,
          interfaceType: input.interface_type ?? 'openai',
          requestTimeoutSeconds: input.request_timeout_seconds ?? null,
          streamEnabled: input.stream_enabled ?? true,
          customHeaders: input.custom_headers ?? {},
          apiKeyCiphertext: ciphertext,
          apiKeyLast4: last4,
          status: 'active',
          lastTestStatus: 'untested',
        })
        .returning();
      if (!created) {
        throw new Error('Failed to create model service');
      }
      let createdKey: ModelServiceKeyRow | null = null;
      if (hasKey) {
        const [keyRow] = await tx
          .insert(modelServiceKeys)
          .values({
            userId,
            serviceId: created.id,
            apiKeyCiphertext: ciphertext,
            apiKeyLast4: last4,
            enabled: true,
          })
          .returning();
        createdKey = keyRow ?? null;
        await tx.insert(auditLogs).values({
          actorUserId: userId,
          targetUserId: userId,
          action: 'model.api_key_update',
          resourceType: 'model_service',
          resourceId: created.id,
          metadataJson: { operation: 'create', provider_key: created.providerKey },
          ipHash: options.ipHash,
        });
      }
      return toModelServiceDto(created, createdKey ? [createdKey] : []);
    });
  } catch (error) {
    if (isUniqueConstraintViolation(error, ['model_services_user_provider_url_unique'])) {
      throw modelConfigConflict('该服务商标识与 Base URL 的服务商已存在');
    }
    throw error;
  }
}

/** Updates a model service; key/base URL changes invalidate the previous test result. */
export async function updateModelService(
  userId: string,
  serviceId: string,
  patch: UpdateModelServicePatch,
  options: { ipHash: string | null },
): Promise<ModelServiceDto> {
  try {
    return await getDb().transaction(async (tx) => {
      await lockUser(tx, userId);
      const [existing] = await tx
        .select()
        .from(modelServices)
        .where(
          and(
            eq(modelServices.id, serviceId),
            eq(modelServices.userId, userId),
            isNull(modelServices.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      if (!existing) {
        throw modelServiceNotFound();
      }
      if (patch.status === 'disabled') {
        const serviceModels = await tx
          .select({ id: models.id })
          .from(models)
          .where(and(eq(models.userId, userId), eq(models.serviceId, serviceId)));
        await assertModelsNotInUse(
          tx,
          userId,
          serviceModels.map((row) => row.id),
        );
      }

      const updates: Partial<typeof modelServices.$inferInsert> = {};
      const changedFields: string[] = [];
      let keyRotated = false;
      if (patch.display_name !== undefined && patch.display_name !== existing.displayName) {
        updates.displayName = patch.display_name;
        changedFields.push('display_name');
      }
      if (patch.base_url !== undefined && patch.base_url !== existing.baseUrl) {
        updates.baseUrl = patch.base_url;
        changedFields.push('base_url');
        updates.lastTestStatus = 'untested';
        updates.lastTestAt = null;
        updates.lastTestError = null;
      }
      if (patch.interface_type !== undefined && patch.interface_type !== existing.interfaceType) {
        updates.interfaceType = patch.interface_type;
        changedFields.push('interface_type');
      }
      if (
        patch.request_timeout_seconds !== undefined &&
        patch.request_timeout_seconds !== existing.requestTimeoutSeconds
      ) {
        updates.requestTimeoutSeconds = patch.request_timeout_seconds;
        changedFields.push('request_timeout_seconds');
      }
      if (patch.stream_enabled !== undefined && patch.stream_enabled !== existing.streamEnabled) {
        updates.streamEnabled = patch.stream_enabled;
        changedFields.push('stream_enabled');
      }
      if (patch.custom_headers !== undefined) {
        const currentHeaders = normalizeCustomHeaders(existing.customHeaders);
        if (JSON.stringify(currentHeaders) !== JSON.stringify(patch.custom_headers)) {
          updates.customHeaders = patch.custom_headers;
          changedFields.push('custom_headers');
        }
      }
      if (patch.api_key !== undefined) {
        updates.apiKeyCiphertext = encryptApiKey(patch.api_key);
        updates.apiKeyLast4 = getApiKeyLast4(patch.api_key);
        changedFields.push('api_key');
        keyRotated = true;
        updates.lastTestStatus = 'untested';
        updates.lastTestAt = null;
        updates.lastTestError = null;
      }
      if (patch.status !== undefined && patch.status !== existing.status) {
        updates.status = patch.status;
        changedFields.push('status');
      }
      if (Object.keys(updates).length === 0) {
        const existingKeys = await tx
          .select()
          .from(modelServiceKeys)
          .where(eq(modelServiceKeys.serviceId, serviceId))
          .orderBy(asc(modelServiceKeys.createdAt), asc(modelServiceKeys.id));
        return toModelServiceDto(existing, existingKeys);
      }
      const [updated] = await tx
        .update(modelServices)
        .set(updates)
        .where(
          and(
            eq(modelServices.id, serviceId),
            eq(modelServices.userId, userId),
            isNull(modelServices.deletedAt),
          ),
        )
        .returning();
      if (!updated) {
        throw modelServiceNotFound();
      }
      if (keyRotated) {
        await tx.delete(modelServiceKeys).where(eq(modelServiceKeys.serviceId, serviceId));
        await tx.insert(modelServiceKeys).values({
          userId,
          serviceId,
          apiKeyCiphertext: updated.apiKeyCiphertext,
          apiKeyLast4: updated.apiKeyLast4,
          enabled: true,
        });
        await tx.insert(auditLogs).values({
          actorUserId: userId,
          targetUserId: userId,
          action: 'model.api_key_update',
          resourceType: 'model_service',
          resourceId: serviceId,
          metadataJson: { operation: 'rotate', provider_key: updated.providerKey },
          ipHash: options.ipHash,
        });
      }
      const nextKeys = await tx
        .select()
        .from(modelServiceKeys)
        .where(eq(modelServiceKeys.serviceId, serviceId))
        .orderBy(asc(modelServiceKeys.createdAt), asc(modelServiceKeys.id));
      return toModelServiceDto(updated, nextKeys);
    });
  } catch (error) {
    if (isUniqueConstraintViolation(error, ['model_services_user_provider_url_unique'])) {
      throw modelConfigConflict('该服务商标识与 Base URL 的服务商已存在');
    }
    throw error;
  }
}

/** Soft-deletes a service and all its models after checking bindings and KB references. */
export async function deleteModelService(userId: string, serviceId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    await lockUser(tx, userId);
    const [existing] = await tx
      .select({ id: modelServices.id })
      .from(modelServices)
      .where(
        and(
          eq(modelServices.id, serviceId),
          eq(modelServices.userId, userId),
          isNull(modelServices.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!existing) {
      throw modelServiceNotFound();
    }
    const serviceModels = await tx
      .select({ id: models.id })
      .from(models)
      .where(and(eq(models.userId, userId), eq(models.serviceId, serviceId)));
    await assertModelsNotInUse(
      tx,
      userId,
      serviceModels.map((row) => row.id),
    );
    const deletedAt = new Date();
    await tx
      .update(modelServices)
      .set({ deletedAt })
      .where(and(eq(modelServices.id, serviceId), eq(modelServices.userId, userId)));
    await tx
      .update(models)
      .set({ deletedAt })
      .where(
        and(eq(models.userId, userId), eq(models.serviceId, serviceId), isNull(models.deletedAt)),
      );
  });
}

/** Lists all non-deleted models owned by the user across non-deleted services. */
export async function listModels(userId: string): Promise<ModelDto[]> {
  const rows = await getDb()
    .select(modelSelection)
    .from(models)
    .innerJoin(
      modelServices,
      and(eq(models.serviceId, modelServices.id), eq(models.userId, modelServices.userId)),
    )
    .where(
      and(eq(models.userId, userId), isNull(models.deletedAt), isNull(modelServices.deletedAt)),
    )
    .orderBy(asc(models.createdAt), asc(models.id));
  return rows.map(toModelDto);
}

/** Creates a model under an owned service with per-user quota enforcement. */
export async function createModel(userId: string, input: CreateModelInput): Promise<ModelDto> {
  try {
    return await getDb().transaction(async (tx) => {
      await lockUser(tx, userId);
      const [service] = await tx
        .select({ id: modelServices.id })
        .from(modelServices)
        .where(
          and(
            eq(modelServices.id, input.service_id),
            eq(modelServices.userId, userId),
            isNull(modelServices.deletedAt),
          ),
        )
        .limit(1);
      if (!service) {
        throw modelServiceNotFound();
      }
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(models)
        .where(and(eq(models.userId, userId), isNull(models.deletedAt)));
      const used = Number(countRow?.count ?? 0);
      if (used >= MAX_MODELS) {
        throw modelQuotaExceeded('models', MAX_MODELS, used);
      }
      const [created] = await tx
        .insert(models)
        .values({
          userId,
          serviceId: input.service_id,
          name: input.name,
          modelType: input.model_type,
          modelGroup: input.model_group ?? '',
          displayName: input.display_name ?? '',
          modelKinds: input.model_kinds ?? defaultModelKindsForType(input.model_type),
          contextWindow: input.context_window ?? null,
          maxOutputTokens: input.max_output_tokens ?? null,
          capabilitiesJson: input.capabilities,
          enabled: true,
          inputPricePerMillion: input.input_price_per_million.toFixed(6),
          outputPricePerMillion: input.output_price_per_million.toFixed(6),
          priceConfigured: input.input_price_per_million > 0 || input.output_price_per_million > 0,
        })
        .returning();
      if (!created) {
        throw new Error('Failed to create model');
      }
      return toModelDto(created);
    });
  } catch (error) {
    if (isUniqueConstraintViolation(error, ['models_service_name_type_unique'])) {
      throw modelConfigConflict('该服务商下已存在同名同类型模型');
    }
    throw error;
  }
}

/** Updates a model; disabling is blocked while bindings or KB references exist. */
export async function updateModel(
  userId: string,
  modelId: string,
  patch: UpdateModelPatch,
): Promise<ModelDto> {
  try {
    return await getDb().transaction(async (tx) => {
      await lockUser(tx, userId);
      const [existing] = await tx
        .select(modelSelection)
        .from(models)
        .innerJoin(
          modelServices,
          and(eq(models.serviceId, modelServices.id), eq(models.userId, modelServices.userId)),
        )
        .where(
          and(
            eq(models.id, modelId),
            eq(models.userId, userId),
            isNull(models.deletedAt),
            isNull(modelServices.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      if (!existing) {
        throw modelNotFound();
      }
      if (patch.enabled === false) {
        await assertModelsNotInUse(tx, userId, [modelId]);
      }
      const updates: Partial<typeof models.$inferInsert> = {};
      if (patch.name !== undefined && patch.name !== existing.name) {
        updates.name = patch.name;
      }
      if (patch.enabled !== undefined && patch.enabled !== existing.enabled) {
        updates.enabled = patch.enabled;
      }
      if (patch.capabilities !== undefined) {
        updates.capabilitiesJson = patch.capabilities;
      }
      if (patch.input_price_per_million !== undefined) {
        updates.inputPricePerMillion = patch.input_price_per_million.toFixed(6);
      }
      if (patch.output_price_per_million !== undefined) {
        updates.outputPricePerMillion = patch.output_price_per_million.toFixed(6);
      }
      if (patch.model_group !== undefined) {
        updates.modelGroup = patch.model_group;
      }
      if (patch.display_name !== undefined) {
        updates.displayName = patch.display_name;
      }
      if (patch.model_kinds !== undefined) {
        updates.modelKinds = patch.model_kinds;
      }
      if (patch.context_window !== undefined) {
        updates.contextWindow = patch.context_window;
      }
      if (patch.max_output_tokens !== undefined) {
        updates.maxOutputTokens = patch.max_output_tokens;
      }
      // 只要操作者显式提交过单价（哪怕是 0，代表免费额度），就视为「已定价」。
      if (
        patch.input_price_per_million !== undefined ||
        patch.output_price_per_million !== undefined
      ) {
        updates.priceConfigured = true;
      }
      if (Object.keys(updates).length === 0) {
        return toModelDto(existing);
      }
      const [updated] = await tx
        .update(models)
        .set(updates)
        .where(and(eq(models.id, modelId), eq(models.userId, userId), isNull(models.deletedAt)))
        .returning();
      if (!updated) {
        throw modelNotFound();
      }
      return toModelDto(updated);
    });
  } catch (error) {
    if (isUniqueConstraintViolation(error, ['models_service_name_type_unique'])) {
      throw modelConfigConflict('该服务商下已存在同名同类型模型');
    }
    throw error;
  }
}

/** Soft-deletes an unreferenced model. */
export async function deleteModel(userId: string, modelId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    await lockUser(tx, userId);
    const [existing] = await tx
      .select({ id: models.id })
      .from(models)
      .innerJoin(
        modelServices,
        and(eq(models.serviceId, modelServices.id), eq(models.userId, modelServices.userId)),
      )
      .where(
        and(
          eq(models.id, modelId),
          eq(models.userId, userId),
          isNull(models.deletedAt),
          isNull(modelServices.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!existing) {
      throw modelNotFound();
    }
    await assertModelsNotInUse(tx, userId, [modelId]);
    await tx
      .update(models)
      .set({ deletedAt: new Date() })
      .where(and(eq(models.id, modelId), eq(models.userId, userId)));
  });
}

function modelKeyNotFound(): AppError {
  return new AppError({
    code: 'MODEL_NOT_FOUND',
    message: 'API 密钥不存在或不属于当前服务商',
    status: 404,
  });
}

async function loadServiceKeys(tx: ModelTx, serviceId: string): Promise<ModelServiceKeyRow[]> {
  return tx
    .select()
    .from(modelServiceKeys)
    .where(eq(modelServiceKeys.serviceId, serviceId))
    .orderBy(asc(modelServiceKeys.createdAt), asc(modelServiceKeys.id));
}

async function lockOwnedService(
  tx: ModelTx,
  userId: string,
  serviceId: string,
): Promise<ModelServiceRow> {
  const [service] = await tx
    .select()
    .from(modelServices)
    .where(
      and(
        eq(modelServices.id, serviceId),
        eq(modelServices.userId, userId),
        isNull(modelServices.deletedAt),
      ),
    )
    .limit(1)
    .for('update');
  if (!service) {
    throw modelServiceNotFound();
  }
  return service;
}

/**
 * Re-syncs the active primary key cached on model_services with the first enabled
 * row in model_service_keys. Runtime callers (gateway / connection test) keep reading
 * the cached ciphertext, so adding/removing/toggling keys takes effect immediately.
 */
async function syncPrimaryKey(tx: ModelTx, serviceId: string): Promise<ModelServiceRow> {
  const keys = await loadServiceKeys(tx, serviceId);
  const active = keys.find((key) => key.enabled);
  const [current] = await tx
    .select()
    .from(modelServices)
    .where(eq(modelServices.id, serviceId))
    .limit(1);
  if (!current) {
    throw modelServiceNotFound();
  }
  if (!active) {
    throw modelConfigInvalid('至少保留一个启用的 API 密钥');
  }
  if (
    current.apiKeyCiphertext === active.apiKeyCiphertext &&
    current.apiKeyLast4 === active.apiKeyLast4
  ) {
    return current;
  }
  const [updated] = await tx
    .update(modelServices)
    .set({
      apiKeyCiphertext: active.apiKeyCiphertext,
      apiKeyLast4: active.apiKeyLast4,
      lastTestStatus: 'untested',
      lastTestAt: null,
      lastTestError: null,
    })
    .where(eq(modelServices.id, serviceId))
    .returning();
  if (!updated) {
    throw modelServiceNotFound();
  }
  return updated;
}

/** Lists the masked API keys of one owned model service in creation order. */
export async function listModelServiceKeys(
  userId: string,
  serviceId: string,
): Promise<ModelServiceKeyDto[]> {
  const db = getDb();
  const [service] = await db
    .select({ id: modelServices.id })
    .from(modelServices)
    .where(
      and(
        eq(modelServices.id, serviceId),
        eq(modelServices.userId, userId),
        isNull(modelServices.deletedAt),
      ),
    )
    .limit(1);
  if (!service) {
    throw modelServiceNotFound();
  }
  const rows = await db
    .select()
    .from(modelServiceKeys)
    .where(eq(modelServiceKeys.serviceId, serviceId))
    .orderBy(asc(modelServiceKeys.createdAt), asc(modelServiceKeys.id));
  return rows.map(toModelServiceKeyDto);
}

/** Adds an enabled API key; becomes the primary key when the service had none. */
export async function createModelServiceKey(
  userId: string,
  serviceId: string,
  input: CreateModelServiceKeyInput,
  options: { ipHash: string | null },
): Promise<ModelServiceDto> {
  return getDb().transaction(async (tx) => {
    await lockUser(tx, userId);
    await lockOwnedService(tx, userId, serviceId);
    const existing = await loadServiceKeys(tx, serviceId);
    if (existing.length >= MAX_SERVICE_KEYS) {
      throw modelConfigInvalid(`每个服务商最多保存 ${MAX_SERVICE_KEYS} 个 API 密钥`);
    }
    const ciphertext = encryptApiKey(input.api_key);
    const last4 = getApiKeyLast4(input.api_key);
    await tx.insert(modelServiceKeys).values({
      userId,
      serviceId,
      apiKeyCiphertext: ciphertext,
      apiKeyLast4: last4,
      enabled: true,
    });
    const updated = existing.some((key) => key.enabled)
      ? await lockOwnedService(tx, userId, serviceId)
      : await syncPrimaryKey(tx, serviceId);
    await tx.insert(auditLogs).values({
      actorUserId: userId,
      targetUserId: userId,
      action: 'model.api_key_update',
      resourceType: 'model_service',
      resourceId: serviceId,
      metadataJson: { operation: 'add', provider_key: updated.providerKey },
      ipHash: options.ipHash,
    });
    return toModelServiceDto(updated, await loadServiceKeys(tx, serviceId));
  });
}

/** Enables or disables one API key; refuses to leave the service without an enabled key. */
export async function updateModelServiceKey(
  userId: string,
  serviceId: string,
  keyId: string,
  patch: UpdateModelServiceKeyPatch,
  options: { ipHash: string | null },
): Promise<ModelServiceDto> {
  return getDb().transaction(async (tx) => {
    await lockUser(tx, userId);
    const service = await lockOwnedService(tx, userId, serviceId);
    const [key] = await tx
      .select()
      .from(modelServiceKeys)
      .where(and(eq(modelServiceKeys.id, keyId), eq(modelServiceKeys.serviceId, serviceId)))
      .limit(1)
      .for('update');
    if (!key) {
      throw modelKeyNotFound();
    }
    if (key.enabled !== patch.enabled) {
      if (!patch.enabled) {
        const enabledKeys = await loadServiceKeys(tx, serviceId);
        if (enabledKeys.filter((item) => item.enabled).length <= 1) {
          throw modelConfigInvalid('至少保留一个启用的 API 密钥');
        }
      }
      await tx
        .update(modelServiceKeys)
        .set({ enabled: patch.enabled })
        .where(eq(modelServiceKeys.id, keyId));
      await tx.insert(auditLogs).values({
        actorUserId: userId,
        targetUserId: userId,
        action: 'model.api_key_update',
        resourceType: 'model_service',
        resourceId: serviceId,
        metadataJson: {
          operation: patch.enabled ? 'enable' : 'disable',
          provider_key: service.providerKey,
        },
        ipHash: options.ipHash,
      });
    }
    const updated = await syncPrimaryKey(tx, serviceId);
    return toModelServiceDto(updated, await loadServiceKeys(tx, serviceId));
  });
}

/** Deletes one API key; refuses to delete the last enabled key. */
export async function deleteModelServiceKey(
  userId: string,
  serviceId: string,
  keyId: string,
): Promise<ModelServiceDto> {
  return getDb().transaction(async (tx) => {
    await lockUser(tx, userId);
    await lockOwnedService(tx, userId, serviceId);
    const [key] = await tx
      .select()
      .from(modelServiceKeys)
      .where(and(eq(modelServiceKeys.id, keyId), eq(modelServiceKeys.serviceId, serviceId)))
      .limit(1)
      .for('update');
    if (!key) {
      throw modelKeyNotFound();
    }
    if (key.enabled) {
      const keys = await loadServiceKeys(tx, serviceId);
      if (keys.filter((item) => item.enabled).length <= 1) {
        throw modelConfigInvalid('至少保留一个启用的 API 密钥，可先新增再删除');
      }
    }
    await tx.delete(modelServiceKeys).where(eq(modelServiceKeys.id, keyId));
    const updated = await syncPrimaryKey(tx, serviceId);
    return toModelServiceDto(updated, await loadServiceKeys(tx, serviceId));
  });
}

/** Derives the display group from an upstream model id (e.g. deepseek-chat -> deepseek). */
export function guessModelGroup(name: string): string {
  const text = String(name || '').trim();
  if (!text) return '';
  if (text.includes('/')) return (text.split('/')[0] || text).toLowerCase().slice(0, 60);
  const head = text.split(/[-_\s]/)[0] || text;
  return head.toLowerCase().slice(0, 60);
}

export interface FetchProviderModelsOutcome {
  fetched_count: number;
  created_count: number;
  total_models: number;
  created_model_ids: string[];
}

/**
 * Pulls the upstream model list from an OpenAI-compatible provider and imports
 * models that are not yet registered under the service (as text/chat, grouped by
 * id prefix). Upstream errors bubble up as AppError; nothing is fabricated.
 */
export async function fetchProviderModels(
  userId: string,
  serviceId: string,
): Promise<FetchProviderModelsOutcome> {
  const db = getDb();
  const [service] = await db
    .select()
    .from(modelServices)
    .where(
      and(
        eq(modelServices.id, serviceId),
        eq(modelServices.userId, userId),
        isNull(modelServices.deletedAt),
      ),
    )
    .limit(1);
  if (!service) {
    throw modelServiceNotFound();
  }
  if (!service.apiKeyCiphertext) {
    throw modelConfigInvalid('该服务商尚未配置 API 密钥，请先新增密钥再拉取模型');
  }
  if (service.interfaceType === 'anthropic') {
    throw modelConfigInvalid('Anthropic 接口类型暂未接入协议适配，请改用 OpenAI 兼容或自定义');
  }
  const outcome = await listProviderModels({
    baseUrl: service.baseUrl,
    apiKey: decryptApiKey(service.apiKeyCiphertext),
    providerKey: service.providerKey,
    timeoutMs:
      (service.requestTimeoutSeconds ?? undefined)
        ? service.requestTimeoutSeconds! * 1000
        : undefined,
    extraHeaders: normalizeCustomHeaders(service.customHeaders),
  });
  if (!outcome.ok) {
    throw new AppError({
      code: outcome.error_code ?? 'MODEL_UNAVAILABLE',
      message: outcome.message,
      status: 503,
    });
  }
  const fetchedIds = Array.from(new Set(outcome.model_ids.map((id) => id.trim()).filter(Boolean)));
  return db.transaction(async (tx) => {
    await lockUser(tx, userId);
    const existing = await tx
      .select({ id: models.id, name: models.name })
      .from(models)
      .where(
        and(eq(models.userId, userId), eq(models.serviceId, serviceId), isNull(models.deletedAt)),
      );
    const existingNames = new Set(existing.map((row) => row.name.toLowerCase()));
    const missing = fetchedIds.filter((id) => !existingNames.has(id.toLowerCase()));
    if (existing.length + missing.length > MAX_MODELS) {
      throw modelQuotaExceeded('models', MAX_MODELS, existing.length);
    }
    const createdIds: string[] = [];
    for (const name of missing) {
      try {
        const [created] = await tx
          .insert(models)
          .values({
            userId,
            serviceId,
            name: name.slice(0, 160),
            modelType: 'chat',
            modelGroup: guessModelGroup(name),
            modelKinds: defaultModelKindsForType('chat'),
            contextWindow: null,
            maxOutputTokens: null,
            capabilitiesJson: {},
            enabled: true,
            inputPricePerMillion: '0',
            outputPricePerMillion: '0',
            priceConfigured: false,
          })
          .returning({ id: models.id });
        if (created) createdIds.push(created.id);
      } catch (error) {
        if (!isUniqueConstraintViolation(error, ['models_service_name_type_unique'])) {
          throw error;
        }
      }
    }
    return {
      fetched_count: fetchedIds.length,
      created_count: createdIds.length,
      total_models: existing.length + createdIds.length,
      created_model_ids: createdIds,
    };
  });
}

export interface ModelReferenceDto {
  binding_keys: string[];
  knowledge_bases: Array<{ id: string; name: string }>;
}

/** Lists what prevents deleting or disabling one model: bindings and knowledge bases. */
export async function getModelReferences(
  userId: string,
  modelId: string,
): Promise<ModelReferenceDto> {
  const db = getDb();
  const [model] = await db
    .select({ id: models.id })
    .from(models)
    .where(and(eq(models.id, modelId), eq(models.userId, userId), isNull(models.deletedAt)))
    .limit(1);
  if (!model) {
    throw modelNotFound();
  }
  const bindingRows = await db
    .select({ bindingKey: modelBindings.bindingKey })
    .from(modelBindings)
    .where(and(eq(modelBindings.userId, userId), eq(modelBindings.modelId, modelId)))
    .orderBy(asc(modelBindings.bindingKey));
  const kbRows = await db
    .select({ id: knowledgeBases.id, name: knowledgeBases.name })
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.userId, userId),
        isNull(knowledgeBases.deletedAt),
        or(
          eq(knowledgeBases.embeddingModelId, modelId),
          sql`${knowledgeBases.settingsJson}->>'dataset_text_model_id' = ${modelId}`,
          sql`${knowledgeBases.settingsJson}->>'dataset_image_model_id' = ${modelId}`,
        ),
      ),
    )
    .orderBy(asc(knowledgeBases.name));
  return {
    binding_keys: bindingRows.map((row) => row.bindingKey),
    knowledge_bases: kbRows.map((row) => ({ id: row.id, name: row.name })),
  };
}

export interface ModelServiceReferenceDto {
  binding_keys: string[];
  knowledge_bases: Array<{ id: string; name: string }>;
}

/**
 * Lists what currently prevents a service from being disabled: default bindings
 * and knowledge bases that pin one of its models. The model-服务商 page uses it to
 * explain and link to the blocker instead of letting the switch fail.
 */
export async function getModelServiceReferences(
  userId: string,
  serviceId: string,
): Promise<ModelServiceReferenceDto> {
  const db = getDb();
  const [service] = await db
    .select({ id: modelServices.id })
    .from(modelServices)
    .where(
      and(
        eq(modelServices.id, serviceId),
        eq(modelServices.userId, userId),
        isNull(modelServices.deletedAt),
      ),
    )
    .limit(1);
  if (!service) {
    throw modelServiceNotFound();
  }
  const serviceModels = await db
    .select({ id: models.id })
    .from(models)
    .where(
      and(eq(models.userId, userId), eq(models.serviceId, serviceId), isNull(models.deletedAt)),
    );
  const modelIds = serviceModels.map((row) => row.id);
  if (modelIds.length === 0) {
    return { binding_keys: [], knowledge_bases: [] };
  }
  const bindingRows = await db
    .select({ bindingKey: modelBindings.bindingKey })
    .from(modelBindings)
    .where(and(eq(modelBindings.userId, userId), inArray(modelBindings.modelId, modelIds)))
    .orderBy(asc(modelBindings.bindingKey));
  const kbRows = await db
    .select({ id: knowledgeBases.id, name: knowledgeBases.name })
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.userId, userId),
        isNull(knowledgeBases.deletedAt),
        inArray(knowledgeBases.embeddingModelId, modelIds),
      ),
    )
    .orderBy(asc(knowledgeBases.name));
  return {
    binding_keys: bindingRows.map((row) => row.bindingKey),
    knowledge_bases: kbRows.map((row) => ({ id: row.id, name: row.name })),
  };
}

/** Returns the user's three model bindings with missing keys represented as null. */
export async function getModelBindings(userId: string): Promise<ModelBindingsDto> {
  return getDb().transaction((tx) => selectBindings(tx, userId));
}

/**
 * Atomically replaces all model bindings.
 *
 * Every non-null binding must reference an owned, enabled, non-deleted model
 * of the matching type under an active non-deleted service.
 */
export async function updateModelBindings(
  userId: string,
  next: ModelBindingsDto,
): Promise<ModelBindingsDto> {
  return getDb().transaction(async (tx) => {
    await lockUser(tx, userId);
    const requested = BINDING_KEYS.map((key) => ({ key, modelId: next[key] }));
    const ids = Array.from(
      new Set(requested.map((item) => item.modelId).filter((id): id is string => Boolean(id))),
    );
    const rows =
      ids.length === 0
        ? []
        : await tx
            .select({
              id: models.id,
              name: models.name,
              modelType: models.modelType,
              enabled: models.enabled,
              serviceStatus: modelServices.status,
            })
            .from(models)
            .innerJoin(
              modelServices,
              and(eq(models.serviceId, modelServices.id), eq(models.userId, modelServices.userId)),
            )
            .where(
              and(
                eq(models.userId, userId),
                inArray(models.id, ids),
                isNull(models.deletedAt),
                isNull(modelServices.deletedAt),
              ),
            );
    const rowMap = new Map(rows.map((row) => [row.id, row]));
    for (const item of requested) {
      if (!item.modelId) {
        continue;
      }
      const row = rowMap.get(item.modelId);
      if (!row) {
        throw modelNotFound();
      }
      const expectedType: ModelType = item.key === 'embedding' ? 'embedding' : 'chat';
      if (row.modelType !== expectedType) {
        throw modelConfigInvalid(`绑定 ${item.key} 只能指向 ${expectedType} 类型模型`, {
          binding_key: item.key,
          model_id: item.modelId,
          expected_model_type: expectedType,
          actual_model_type: row.modelType,
        });
      }
      if (!row.enabled) {
        throw modelConfigInvalid('只能绑定已启用的模型', {
          binding_key: item.key,
          model_id: item.modelId,
          reason: 'model_disabled',
        });
      }
      if (row.serviceStatus !== 'active') {
        throw modelConfigInvalid('只能绑定已启用服务商下的模型', {
          binding_key: item.key,
          model_id: item.modelId,
          reason: 'service_disabled',
        });
      }
    }
    for (const item of requested) {
      if (!item.modelId) {
        await tx
          .delete(modelBindings)
          .where(and(eq(modelBindings.userId, userId), eq(modelBindings.bindingKey, item.key)));
      } else {
        await tx
          .insert(modelBindings)
          .values({ userId, bindingKey: item.key, modelId: item.modelId })
          .onConflictDoUpdate({
            target: [modelBindings.userId, modelBindings.bindingKey],
            set: { modelId: item.modelId },
          });
      }
    }
    return selectBindings(tx, userId);
  });
}

export interface ResolvedModelConfig {
  binding_key: (typeof BINDING_KEYS)[number];
  model_id: string;
  model_name: string;
  model_type: ModelType;
  capabilities: ModelCapabilities;
  service_id: string;
  provider_key: string;
  display_name: string;
  base_url: string;
  api_key: string;
  interface_type: ModelServiceInterfaceType;
  request_timeout_seconds: number | null;
  stream_enabled: boolean;
  custom_headers: Record<string, string>;
}

/**
 * Resolves and decrypts the current bound model for a new server-side request.
 *
 * Always reads the binding from PostgreSQL (no cache), so binding changes take
 * effect immediately for subsequent requests. Missing or disabled bindings
 * raise `MODEL_NOT_CONFIGURED` instead of falling back to a fake model.
 */
export async function resolveBoundModel(
  userId: string,
  bindingKey: (typeof BINDING_KEYS)[number],
): Promise<ResolvedModelConfig> {
  const [row] = await getDb()
    .select({
      bindingKey: modelBindings.bindingKey,
      modelId: models.id,
      modelName: models.name,
      modelType: models.modelType,
      capabilitiesJson: models.capabilitiesJson,
      serviceId: modelServices.id,
      providerKey: modelServices.providerKey,
      displayName: modelServices.displayName,
      baseUrl: modelServices.baseUrl,
      interfaceType: modelServices.interfaceType,
      requestTimeoutSeconds: modelServices.requestTimeoutSeconds,
      streamEnabled: modelServices.streamEnabled,
      customHeaders: modelServices.customHeaders,
      apiKeyCiphertext: modelServices.apiKeyCiphertext,
    })
    .from(modelBindings)
    .innerJoin(
      models,
      and(eq(modelBindings.modelId, models.id), eq(modelBindings.userId, models.userId)),
    )
    .innerJoin(
      modelServices,
      and(eq(models.serviceId, modelServices.id), eq(models.userId, modelServices.userId)),
    )
    .where(
      and(
        eq(modelBindings.userId, userId),
        eq(modelBindings.bindingKey, bindingKey),
        isNull(models.deletedAt),
        eq(models.enabled, true),
        isNull(modelServices.deletedAt),
        eq(modelServices.status, 'active'),
      ),
    )
    .limit(1);
  if (!row) {
    throw modelNotConfigured(bindingKey);
  }
  const expectedType: ModelType = bindingKey === 'embedding' ? 'embedding' : 'chat';
  if (row.modelType !== expectedType) {
    throw modelNotConfigured(bindingKey);
  }
  return {
    binding_key: row.bindingKey as (typeof BINDING_KEYS)[number],
    model_id: row.modelId,
    model_name: row.modelName,
    model_type: row.modelType as ModelType,
    capabilities: normalizeCapabilities(row.capabilitiesJson),
    service_id: row.serviceId,
    provider_key: row.providerKey,
    display_name: row.displayName,
    base_url: row.baseUrl,
    api_key: resolveServiceKey(row.apiKeyCiphertext, row.interfaceType),
    interface_type: (row.interfaceType ?? 'openai') as ModelServiceInterfaceType,
    request_timeout_seconds: row.requestTimeoutSeconds ?? null,
    stream_enabled: row.streamEnabled ?? true,
    custom_headers: normalizeCustomHeaders(row.customHeaders),
  };
}

/**
 * Resolves one explicitly referenced enabled model owned by the user.
 * Used by knowledge bases that pin their own embedding / text / image model.
 */
export async function resolveModelById(
  userId: string,
  modelId: string,
  expectedType: ModelType,
): Promise<ResolvedModelConfig> {
  const [row] = await getDb()
    .select({
      modelId: models.id,
      modelName: models.name,
      modelType: models.modelType,
      capabilitiesJson: models.capabilitiesJson,
      serviceId: modelServices.id,
      providerKey: modelServices.providerKey,
      displayName: modelServices.displayName,
      baseUrl: modelServices.baseUrl,
      interfaceType: modelServices.interfaceType,
      requestTimeoutSeconds: modelServices.requestTimeoutSeconds,
      streamEnabled: modelServices.streamEnabled,
      customHeaders: modelServices.customHeaders,
      apiKeyCiphertext: modelServices.apiKeyCiphertext,
    })
    .from(models)
    .innerJoin(
      modelServices,
      and(eq(models.serviceId, modelServices.id), eq(models.userId, modelServices.userId)),
    )
    .where(
      and(
        eq(models.id, modelId),
        eq(models.userId, userId),
        eq(models.modelType, expectedType),
        eq(models.enabled, true),
        isNull(models.deletedAt),
        eq(modelServices.status, 'active'),
        isNull(modelServices.deletedAt),
      ),
    )
    .limit(1);
  if (!row) {
    throw new AppError({
      code: 'MODEL_CONFIG_INVALID',
      message: '知识库绑定的模型不可用，请检查模型服务配置',
      status: 503,
    });
  }
  return {
    binding_key: expectedType === 'embedding' ? 'embedding' : 'chat',
    model_id: row.modelId,
    model_name: row.modelName,
    model_type: row.modelType as ModelType,
    capabilities: normalizeCapabilities(row.capabilitiesJson),
    service_id: row.serviceId,
    provider_key: row.providerKey,
    display_name: row.displayName,
    base_url: row.baseUrl,
    api_key: resolveServiceKey(row.apiKeyCiphertext, row.interfaceType),
    interface_type: (row.interfaceType ?? 'openai') as ModelServiceInterfaceType,
    request_timeout_seconds: row.requestTimeoutSeconds ?? null,
    stream_enabled: row.streamEnabled ?? true,
    custom_headers: normalizeCustomHeaders(row.customHeaders),
  };
}

export interface ModelConnectionTestOutcome {
  result: ConnectionTestResultDto;
  context: {
    service_id: string;
    model_id: string;
    model_type: ModelType;
    provider_key: string;
  };
}

/**
 * Decrypts the active service key and enforces the provider interface boundary:
 * empty key or the not-yet-implemented Anthropic protocol raise a clear config error
 * instead of silently calling the wrong wire format.
 */
function resolveServiceKey(ciphertext: string, interfaceType: string): string {
  if (interfaceType === 'anthropic') {
    throw modelConfigInvalid('Anthropic 接口类型暂未接入协议适配，请改用 OpenAI 兼容或自定义');
  }
  if (!ciphertext) {
    throw modelConfigInvalid('该服务商尚未配置 API 密钥，请先在密钥列表新增密钥');
  }
  return decryptApiKey(ciphertext);
}

/**
 * Tests one model against its provider, persists the status summary on the
 * service and returns a sanitized result suitable for API output and logs.
 */
export async function testModelConnection(
  userId: string,
  serviceId: string,
  input: TestConnectionInput,
  options: { signal?: AbortSignal } = {},
): Promise<ModelConnectionTestOutcome> {
  const db = getDb();
  const [service] = await db
    .select()
    .from(modelServices)
    .where(
      and(
        eq(modelServices.id, serviceId),
        eq(modelServices.userId, userId),
        isNull(modelServices.deletedAt),
      ),
    )
    .limit(1);
  if (!service) {
    throw modelServiceNotFound();
  }

  let model: ModelRow | undefined;
  if (input.model_id) {
    const [selected] = await db
      .select(modelSelection)
      .from(models)
      .where(
        and(
          eq(models.id, input.model_id),
          eq(models.userId, userId),
          eq(models.serviceId, serviceId),
          isNull(models.deletedAt),
        ),
      )
      .limit(1);
    model = selected;
    if (!model) {
      throw modelNotFound('模型不存在、不属于当前服务商或当前用户');
    }
    if (input.model_type && model.modelType !== input.model_type) {
      throw modelConfigInvalid('model_type 与指定模型的类型不一致', {
        model_id: model.id,
        expected_model_type: model.modelType,
        provided_model_type: input.model_type,
      });
    }
  } else if (input.model_type) {
    const [selected] = await db
      .select(modelSelection)
      .from(models)
      .where(
        and(
          eq(models.userId, userId),
          eq(models.serviceId, serviceId),
          eq(models.modelType, input.model_type),
          eq(models.enabled, true),
          isNull(models.deletedAt),
        ),
      )
      .orderBy(asc(models.createdAt), asc(models.id))
      .limit(1);
    if (!selected) {
      throw modelNotFound(
        `该服务商下没有已启用的${input.model_type === 'chat' ? '对话' : ' Embedding '}模型`,
      );
    }
    model = selected;
  } else {
    throw modelConfigInvalid('必须提供 model_id 或 model_type');
  }

  const testingAt = new Date();
  await db
    .update(modelServices)
    .set({ lastTestStatus: 'testing', lastTestAt: testingAt, lastTestError: null })
    .where(
      and(
        eq(modelServices.id, serviceId),
        eq(modelServices.userId, userId),
        isNull(modelServices.deletedAt),
      ),
    );

  let result: ConnectionTestResultDto;
  try {
    const apiKey = resolveServiceKey(service.apiKeyCiphertext, service.interfaceType);
    const outcome = await testProviderConnection({
      baseUrl: service.baseUrl,
      apiKey,
      modelName: model.name,
      modelType: model.modelType as ModelType,
      providerKey: service.providerKey,
      embeddingDimension: EMBEDDING_DIMENSION,
      timeoutMs: service.requestTimeoutSeconds ? service.requestTimeoutSeconds * 1000 : undefined,
      extraHeaders: normalizeCustomHeaders(service.customHeaders),
      signal: options.signal,
    });
    result = outcome;
  } catch (error) {
    result = {
      ok: false,
      latency_ms: 0,
      error_code: 'ENCRYPTION_FAILED',
      message: error instanceof AppError ? error.message : '密钥解密失败，请重新保存 API Key',
    };
  }

  const finishedAt = new Date();
  await db
    .update(modelServices)
    .set({
      lastTestStatus: result.ok ? 'ok' : 'failed',
      lastTestAt: finishedAt,
      lastTestError: result.ok ? null : result.message.slice(0, 500),
    })
    .where(
      and(
        eq(modelServices.id, serviceId),
        eq(modelServices.userId, userId),
        isNull(modelServices.deletedAt),
      ),
    );

  await recordUsageEvent({
    userId,
    providerKey: service.providerKey,
    modelName: model.name,
    operation: 'connection_test',
    status: result.ok ? 'success' : 'failed',
    latencyMs: result.latency_ms,
  });

  return {
    result,
    context: {
      service_id: serviceId,
      model_id: model.id,
      model_type: model.modelType as ModelType,
      provider_key: service.providerKey,
    },
  };
}
