import 'server-only';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { getDb, type Database } from '@/lib/db/client';
import { isUniqueConstraintViolation } from '@/lib/db/errors';
import {
  auditLogs,
  knowledgeBases,
  models,
  modelServiceEndpoints,
  modelServiceKeys,
  modelServices,
  userRetrievalSettings,
  users,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { recordUsageEvent } from '@/lib/usage/record';
import { decryptApiKey, encryptApiKey, getApiKeyLast4 } from './encryption';
import {
  endpointProtocolNotAdaptedMessage,
  isEndpointProtocolReady,
  planEndpointReplacement,
  primaryEndpointBaseUrl,
  selectDefaultChatEndpoint,
  selectEndpointForModelType,
  type ModelEndpointType,
} from './endpoints';
import { isKeyRotationStatus } from './key_rotation';
import {
  listProviderModels,
  testProviderConnection,
  type ProviderConnectionOutcome,
  type ProviderModelsOutcome,
} from './provider_client';
import type {
  ConnectionTestResultDto,
  CreateModelInput,
  CreateModelServiceInput,
  CreateModelServiceKeyInput,
  ModelCapabilities,
  ModelDto,
  ModelKind,
  ModelServiceDto,
  ModelServiceEndpointDto,
  ModelServiceKeyCheckAllDto,
  ModelServiceKeyCheckAllItemDto,
  ModelServiceKeyCheckResultDto,
  ModelServiceKeyDto,
  ModelServiceKeyRevealDto,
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
  modelTypeFromKinds,
} from './validation';

type ModelTx = Parameters<Parameters<Database['transaction']>[0]>[0];
type ModelServiceRow = typeof modelServices.$inferSelect;
type ModelRow = typeof models.$inferSelect;
type ModelServiceKeyRow = typeof modelServiceKeys.$inferSelect;
type ModelServiceEndpointRow = typeof modelServiceEndpoints.$inferSelect;

/** 运行时端点视图：真实持久化行带 id，旧 base_url 回落合成端点 id 为 null。 */
interface ServiceEndpointView {
  id: string | null;
  type: ModelEndpointType;
  base_url: string;
  is_default_chat: boolean;
}

const modelSelection = {
  id: models.id,
  userId: models.userId,
  serviceId: models.serviceId,
  name: models.name,
  modelType: models.modelType,
  modelGroup: models.modelGroup,
  displayName: models.displayName,
  modelKinds: models.modelKinds,
  embeddingDimension: models.embeddingDimension,
  embeddingDimensionsSupported: models.embeddingDimensionsSupported,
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
    message: '该模型配置正被知识库或检索设置引用，请先更换关联配置',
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

/** Builds the 503 error returned when no enabled model of the requested type exists. */
export function buildModelNotConfiguredError(modelType: ModelType): AppError {
  const label =
    modelType === 'chat'
      ? '对话'
      : modelType === 'embedding'
        ? '嵌入'
        : modelType === 'rerank'
          ? '重排'
          : '图片理解';
  return new AppError({
    code: 'MODEL_NOT_CONFIGURED',
    message: `尚未配置可用的${label}模型，请前往「模型服务」添加服务商并启用至少一个${label}模型`,
    status: 503,
    details: { model_type: modelType, guide_path: '/ai-services' },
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
    label: row.label ?? null,
    enabled: row.enabled,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

/** Maps a service endpoint row to its public DTO. */
export function toModelServiceEndpointDto(row: ModelServiceEndpointRow): ModelServiceEndpointDto {
  return {
    id: row.id,
    type: row.type as ModelEndpointType,
    base_url: row.baseUrl,
    is_default_chat: row.isDefaultChat,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

function endpointRowsToViews(rows: ModelServiceEndpointRow[]): ServiceEndpointView[] {
  return rows.map((row) => ({
    id: row.id,
    type: row.type as ModelEndpointType,
    base_url: row.baseUrl,
    is_default_chat: row.isDefaultChat,
  }));
}

/**
 * Runtime endpoints: persisted rows when present; legacy rows inserted before
 * migration 0030 (or directly by old tooling) fall back to `base_url` as an
 * implicit OpenAI Chat default chat endpoint so routing keeps working.
 */
function resolveServiceEndpointViews(
  legacyBaseUrl: string,
  rows: ModelServiceEndpointRow[],
): ServiceEndpointView[] {
  if (rows.length > 0) return endpointRowsToViews(rows);
  return [{ id: null, type: 'openai-chat', base_url: legacyBaseUrl, is_default_chat: true }];
}

function endpointSelectionErrorMessage(modelType: string): string {
  if (modelType === 'embedding' || modelType === 'rerank') {
    return '该服务商尚未配置 OpenAI Chat 端点，无法调用嵌入或重排模型';
  }
  return '该服务商尚未配置可用的对话端点，请先在高级请求配置中添加端点';
}

async function loadServiceEndpoints(
  tx: Pick<Database, 'select'>,
  serviceId: string,
): Promise<ModelServiceEndpointRow[]> {
  return tx
    .select()
    .from(modelServiceEndpoints)
    .where(eq(modelServiceEndpoints.serviceId, serviceId))
    .orderBy(asc(modelServiceEndpoints.createdAt), asc(modelServiceEndpoints.id));
}

/**
 * Loads the encrypted keys runtime calls may use, in enabled-key order
 * (creation order, primary first). Falls back to the legacy cached ciphertext
 * on model_services only when no key rows exist (rows seeded by old tooling).
 */
async function loadEnabledKeyCiphertexts(
  db: Pick<Database, 'select'>,
  service: { id: string; apiKeyCiphertext: string },
): Promise<string[]> {
  const rows = await db
    .select({ ciphertext: modelServiceKeys.apiKeyCiphertext })
    .from(modelServiceKeys)
    .where(and(eq(modelServiceKeys.serviceId, service.id), eq(modelServiceKeys.enabled, true)))
    .orderBy(asc(modelServiceKeys.createdAt), asc(modelServiceKeys.id));
  const ciphertexts = rows.map((row) => row.ciphertext).filter(Boolean);
  if (ciphertexts.length > 0) return ciphertexts;
  return service.apiKeyCiphertext ? [service.apiKeyCiphertext] : [];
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
  endpoints: ModelServiceEndpointRow[] = [],
): ModelServiceDto {
  return {
    id: row.id,
    provider_key: row.providerKey,
    display_name: row.displayName,
    endpoints: endpoints.map(toModelServiceEndpointDto),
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
  const storedType = row.modelType as ModelType;
  const modelKinds = normalizeModelKinds(row.modelKinds, storedType);
  return {
    id: row.id,
    service_id: row.serviceId,
    name: row.name,
    model_type: modelTypeFromKinds(modelKinds),
    model_group: row.modelGroup ?? '',
    display_name: row.displayName ?? '',
    model_kinds: modelKinds,
    embedding_dimension: row.embeddingDimension ?? null,
    embedding_dimensions_supported: row.embeddingDimensionsSupported ?? null,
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

async function getKnowledgeBaseIdsReferencingModels(
  tx: ModelTx,
  userId: string,
  modelIds: string[],
): Promise<Array<{ id: string; name: string }>> {
  if (modelIds.length === 0) {
    return [];
  }
  const rows = await tx
    .select({ id: knowledgeBases.id, name: knowledgeBases.name })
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
  return rows;
}

export interface RetrievalModelReferenceFlags {
  rerank_model: boolean;
  extension_model: boolean;
}

async function getRetrievalModelReferenceFlags(
  db: Pick<Database, 'select'>,
  userId: string,
  modelIds: string[],
): Promise<RetrievalModelReferenceFlags> {
  if (modelIds.length === 0) {
    return { rerank_model: false, extension_model: false };
  }
  const [row] = await db
    .select({
      rerankModelId: userRetrievalSettings.rerankModelId,
      extensionModelId: userRetrievalSettings.extensionModelId,
    })
    .from(userRetrievalSettings)
    .where(eq(userRetrievalSettings.userId, userId))
    .limit(1);
  const ids = new Set(modelIds);
  return {
    rerank_model: row?.rerankModelId != null && ids.has(row.rerankModelId),
    extension_model: row?.extensionModelId != null && ids.has(row.extensionModelId),
  };
}

async function assertModelsNotInUse(
  tx: ModelTx,
  userId: string,
  modelIds: string[],
): Promise<void> {
  const kbRefs = await getKnowledgeBaseIdsReferencingModels(tx, userId, modelIds);
  const retrieval = await getRetrievalModelReferenceFlags(tx, userId, modelIds);
  if (kbRefs.length > 0 || retrieval.rerank_model || retrieval.extension_model) {
    throw modelInUse({
      knowledge_base_ids: kbRefs.map((row) => row.id),
      knowledge_bases: kbRefs,
      retrieval_settings: retrieval,
    });
  }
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
  const serviceIds = rows.map((row) => row.id);
  const keyRows = await db
    .select()
    .from(modelServiceKeys)
    .where(
      and(eq(modelServiceKeys.userId, userId), inArray(modelServiceKeys.serviceId, serviceIds)),
    )
    .orderBy(asc(modelServiceKeys.createdAt), asc(modelServiceKeys.id));
  const byService = new Map<string, ModelServiceKeyRow[]>();
  for (const key of keyRows) {
    const list = byService.get(key.serviceId);
    if (list) list.push(key);
    else byService.set(key.serviceId, [key]);
  }
  const endpointRows = await db
    .select()
    .from(modelServiceEndpoints)
    .where(
      and(
        eq(modelServiceEndpoints.userId, userId),
        inArray(modelServiceEndpoints.serviceId, serviceIds),
      ),
    )
    .orderBy(asc(modelServiceEndpoints.createdAt), asc(modelServiceEndpoints.id));
  const endpointsByService = new Map<string, ModelServiceEndpointRow[]>();
  for (const endpoint of endpointRows) {
    const list = endpointsByService.get(endpoint.serviceId);
    if (list) list.push(endpoint);
    else endpointsByService.set(endpoint.serviceId, [endpoint]);
  }
  return rows.map((row) =>
    toModelServiceDto(row, byService.get(row.id) ?? [], endpointsByService.get(row.id) ?? []),
  );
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
      const primaryEndpoint = selectDefaultChatEndpoint(input.endpoints) ?? input.endpoints[0];
      if (!primaryEndpoint) {
        throw modelConfigInvalid('至少配置一个端点');
      }
      const [created] = await tx
        .insert(modelServices)
        .values({
          userId,
          providerKey: input.provider_key,
          displayName: input.display_name,
          // 兼容镜像列：始终同步为默认对话端点（无对话端点时取第一条端点）地址。
          baseUrl: primaryEndpoint.base_url,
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
      const createdEndpoints = await tx
        .insert(modelServiceEndpoints)
        .values(
          input.endpoints.map((endpoint) => ({
            userId,
            serviceId: created.id,
            type: endpoint.type,
            baseUrl: endpoint.base_url,
            isDefaultChat: endpoint.is_default_chat,
          })),
        )
        .returning();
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
      return toModelServiceDto(created, createdKey ? [createdKey] : [], createdEndpoints);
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

      const existingEndpoints = await tx
        .select()
        .from(modelServiceEndpoints)
        .where(eq(modelServiceEndpoints.serviceId, serviceId))
        .orderBy(asc(modelServiceEndpoints.createdAt), asc(modelServiceEndpoints.id))
        .for('update');
      const updates: Partial<typeof modelServices.$inferInsert> = {};
      const changedFields: string[] = [];
      let keyRotated = false;
      if (patch.display_name !== undefined && patch.display_name !== existing.displayName) {
        updates.displayName = patch.display_name;
        changedFields.push('display_name');
      }
      let endpointsChanged = false;
      let endpointRowsAfter = existingEndpoints;
      if (patch.endpoints !== undefined) {
        const plan = planEndpointReplacement(
          existingEndpoints.map((row) => ({
            id: row.id,
            type: row.type as ModelEndpointType,
            base_url: row.baseUrl,
            is_default_chat: row.isDefaultChat,
          })),
          patch.endpoints,
        );
        if (plan.unknownIds.length > 0) {
          throw modelConfigInvalid('端点不存在或不属于当前服务商，请刷新后重试', {
            unknown_endpoint_ids: plan.unknownIds,
          });
        }
        if (plan.changed) {
          if (plan.deletes.length > 0) {
            await tx
              .delete(modelServiceEndpoints)
              .where(
                and(
                  eq(modelServiceEndpoints.serviceId, serviceId),
                  inArray(modelServiceEndpoints.id, plan.deletes),
                ),
              );
          }
          for (const update of plan.updates) {
            await tx
              .update(modelServiceEndpoints)
              .set({
                type: update.type,
                baseUrl: update.base_url,
                isDefaultChat: update.is_default_chat,
              })
              .where(
                and(
                  eq(modelServiceEndpoints.id, update.id),
                  eq(modelServiceEndpoints.serviceId, serviceId),
                ),
              );
          }
          if (plan.creates.length > 0) {
            await tx.insert(modelServiceEndpoints).values(
              plan.creates.map((item) => ({
                userId,
                serviceId,
                type: item.type,
                baseUrl: item.base_url,
                isDefaultChat: item.is_default_chat,
              })),
            );
          }
          endpointRowsAfter = await loadServiceEndpoints(tx, serviceId);
          endpointsChanged = true;
          changedFields.push('endpoints');
        }
      } else if (patch.base_url !== undefined) {
        // 兼容旧客户端：base_url 等价于修改默认对话端点地址（无端点时补建 OpenAI Chat 默认端点）。
        const views = resolveServiceEndpointViews(existing.baseUrl, existingEndpoints);
        const target = selectDefaultChatEndpoint(views) ?? views[0] ?? null;
        if (!target || target.base_url !== patch.base_url) {
          if (target?.id) {
            await tx
              .update(modelServiceEndpoints)
              .set({ baseUrl: patch.base_url })
              .where(eq(modelServiceEndpoints.id, target.id));
          } else {
            await tx.insert(modelServiceEndpoints).values({
              userId,
              serviceId,
              type: 'openai-chat',
              baseUrl: patch.base_url,
              isDefaultChat: true,
            });
          }
          endpointRowsAfter = await loadServiceEndpoints(tx, serviceId);
          endpointsChanged = true;
          changedFields.push('base_url');
        }
      }
      if (endpointsChanged) {
        const mirrorUrl = primaryEndpointBaseUrl(
          resolveServiceEndpointViews(existing.baseUrl, endpointRowsAfter),
        );
        if (mirrorUrl && mirrorUrl !== existing.baseUrl) {
          updates.baseUrl = mirrorUrl;
        }
        updates.lastTestStatus = 'untested';
        updates.lastTestAt = null;
        updates.lastTestError = null;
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
      let keyRotationCiphertext: string | null = null;
      let keyRotationLast4: string | null = null;
      if (patch.api_key !== undefined) {
        keyRotationCiphertext = encryptApiKey(patch.api_key);
        keyRotationLast4 = getApiKeyLast4(patch.api_key);
        updates.apiKeyCiphertext = keyRotationCiphertext;
        updates.apiKeyLast4 = keyRotationLast4;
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
        return toModelServiceDto(existing, existingKeys, endpointRowsAfter);
      }
      if (keyRotated && keyRotationCiphertext !== null && keyRotationLast4 !== null) {
        // 兼容旧客户端：编辑服务商时提交的 api_key 只更新主密钥（第一把启用密钥）；
        // 服务商还没有启用密钥时新增一把；其它密钥原样保留，不再清空全部密钥。
        const existingKeys = await loadServiceKeys(tx, serviceId);
        const primaryEnabled = existingKeys.find((key) => key.enabled);
        if (primaryEnabled) {
          await tx
            .update(modelServiceKeys)
            .set({ apiKeyCiphertext: keyRotationCiphertext, apiKeyLast4: keyRotationLast4 })
            .where(eq(modelServiceKeys.id, primaryEnabled.id));
        } else {
          await tx.insert(modelServiceKeys).values({
            userId,
            serviceId,
            apiKeyCiphertext: keyRotationCiphertext,
            apiKeyLast4: keyRotationLast4,
            enabled: true,
          });
        }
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
      const finalEndpoints = endpointsChanged
        ? await loadServiceEndpoints(tx, serviceId)
        : existingEndpoints;
      return toModelServiceDto(updated, nextKeys, finalEndpoints);
    });
  } catch (error) {
    if (isUniqueConstraintViolation(error, ['model_services_user_provider_url_unique'])) {
      throw modelConfigConflict('该服务商标识与 Base URL 的服务商已存在');
    }
    throw error;
  }
}

/** Soft-deletes a service and all its models after checking KB references. */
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
          modelType: modelTypeFromKinds(
            input.model_kinds ?? defaultModelKindsForType(input.model_type),
          ),
          modelGroup: input.model_group ?? '',
          displayName: input.display_name ?? '',
          modelKinds: input.model_kinds ?? defaultModelKindsForType(input.model_type),
          embeddingDimension: input.embedding_dimension ?? null,
          embeddingDimensionsSupported: input.embedding_dimensions_supported ?? null,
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
    if (isUniqueConstraintViolation(error, ['models_service_name_unique'])) {
      throw modelConfigConflict('该服务商下已存在同名模型');
    }
    throw error;
  }
}

/** Updates a model; disabling is blocked while KB references exist. */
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
        updates.modelType = modelTypeFromKinds(patch.model_kinds);
      }
      if (patch.embedding_dimension !== undefined) {
        updates.embeddingDimension = patch.embedding_dimension;
      }
      if (patch.embedding_dimensions_supported !== undefined) {
        updates.embeddingDimensionsSupported = patch.embedding_dimensions_supported;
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
    if (isUniqueConstraintViolation(error, ['models_service_name_unique'])) {
      throw modelConfigConflict('该服务商下已存在同名模型');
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
 * Re-syncs the primary key cached on model_services with the first enabled row
 * in model_service_keys. Runtime callers read all enabled key rows and try them
 * in enabled order (401/429 rotation); the cached primary stays the display /
 * legacy single-key mirror and follows the first enabled key immediately.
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
    throw modelConfigInvalid('至少保留一把启用的密钥');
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

function normalizeKeyLabel(label: string | null | undefined): string | null {
  if (label === undefined || label === null) return null;
  const trimmed = label.trim();
  if (!trimmed) return null;
  if (trimmed.length > 64) {
    throw modelConfigInvalid('密钥标签不能超过 64 个字符');
  }
  return trimmed;
}

async function assertApiKeyNotDuplicate(
  tx: ModelTx,
  serviceId: string,
  apiKey: string,
  excludeKeyId?: string,
): Promise<void> {
  const rows = await tx
    .select({ id: modelServiceKeys.id, apiKeyCiphertext: modelServiceKeys.apiKeyCiphertext })
    .from(modelServiceKeys)
    .where(eq(modelServiceKeys.serviceId, serviceId));
  for (const row of rows) {
    if (excludeKeyId && row.id === excludeKeyId) continue;
    try {
      if (decryptApiKey(row.apiKeyCiphertext) === apiKey) {
        throw modelConfigConflict('该密钥已存在');
      }
    } catch (error) {
      if (error instanceof AppError && error.code === 'CONFLICT') throw error;
      // Unreadable historical rows must not block adding or rotating another key.
    }
  }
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
    await assertApiKeyNotDuplicate(tx, serviceId, input.api_key);
    const ciphertext = encryptApiKey(input.api_key);
    const last4 = getApiKeyLast4(input.api_key);
    await tx.insert(modelServiceKeys).values({
      userId,
      serviceId,
      apiKeyCiphertext: ciphertext,
      apiKeyLast4: last4,
      label: normalizeKeyLabel(input.label),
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
    return toModelServiceDto(
      updated,
      await loadServiceKeys(tx, serviceId),
      await loadServiceEndpoints(tx, serviceId),
    );
  });
}

/** Edits one API key in place: enable/disable, label, and/or encrypted key value. */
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

    const operations: Array<'enable' | 'disable' | 'update_label' | 'rotate'> = [];
    if (patch.enabled !== undefined && patch.enabled !== key.enabled) {
      if (!patch.enabled) {
        const enabledKeys = await loadServiceKeys(tx, serviceId);
        if (enabledKeys.filter((item) => item.enabled).length <= 1) {
          throw modelConfigInvalid('至少保留一把启用的密钥');
        }
      }
      await tx
        .update(modelServiceKeys)
        .set({ enabled: patch.enabled })
        .where(eq(modelServiceKeys.id, keyId));
      operations.push(patch.enabled ? 'enable' : 'disable');
    }

    if (patch.label !== undefined) {
      const nextLabel = normalizeKeyLabel(patch.label);
      if (nextLabel !== (key.label ?? null)) {
        await tx
          .update(modelServiceKeys)
          .set({ label: nextLabel })
          .where(eq(modelServiceKeys.id, keyId));
        operations.push('update_label');
      }
    }

    if (patch.api_key !== undefined) {
      let currentPlain: string | null = null;
      try {
        currentPlain = decryptApiKey(key.apiKeyCiphertext);
      } catch {
        currentPlain = null;
      }
      if (currentPlain !== patch.api_key) {
        await assertApiKeyNotDuplicate(tx, serviceId, patch.api_key, keyId);
        const nextCiphertext = encryptApiKey(patch.api_key);
        const nextLast4 = getApiKeyLast4(patch.api_key);
        await tx
          .update(modelServiceKeys)
          .set({ apiKeyCiphertext: nextCiphertext, apiKeyLast4: nextLast4 })
          .where(eq(modelServiceKeys.id, keyId));
        operations.push('rotate');
      }
    }

    if (operations.length > 0) {
      for (const operation of operations) {
        await tx.insert(auditLogs).values({
          actorUserId: userId,
          targetUserId: userId,
          action: 'model.api_key_update',
          resourceType: 'model_service',
          resourceId: serviceId,
          metadataJson: {
            operation,
            provider_key: service.providerKey,
            key_id: keyId,
          },
          ipHash: options.ipHash,
        });
      }
    }

    const updated =
      operations.length > 0
        ? await syncPrimaryKey(tx, serviceId)
        : await lockOwnedService(tx, userId, serviceId);
    return toModelServiceDto(
      updated,
      await loadServiceKeys(tx, serviceId),
      await loadServiceEndpoints(tx, serviceId),
    );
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
        throw modelConfigInvalid('至少保留一把启用的密钥，可先新增再删除');
      }
    }
    await tx.delete(modelServiceKeys).where(eq(modelServiceKeys.id, keyId));
    const updated = await syncPrimaryKey(tx, serviceId);
    return toModelServiceDto(
      updated,
      await loadServiceKeys(tx, serviceId),
      await loadServiceEndpoints(tx, serviceId),
    );
  });
}

/** Decrypts one owned key for an explicit reveal request and audits it without the secret. */
export async function revealModelServiceKey(
  userId: string,
  serviceId: string,
  keyId: string,
  options: { ipHash: string | null },
): Promise<ModelServiceKeyRevealDto> {
  return getDb().transaction(async (tx) => {
    await lockUser(tx, userId);
    const service = await lockOwnedService(tx, userId, serviceId);
    const [key] = await tx
      .select()
      .from(modelServiceKeys)
      .where(and(eq(modelServiceKeys.id, keyId), eq(modelServiceKeys.serviceId, serviceId)))
      .limit(1);
    if (!key) {
      throw modelKeyNotFound();
    }
    const apiKey = decryptApiKey(key.apiKeyCiphertext);
    await tx.insert(auditLogs).values({
      actorUserId: userId,
      targetUserId: userId,
      action: 'model.api_key_reveal',
      resourceType: 'model_service',
      resourceId: serviceId,
      metadataJson: { provider_key: service.providerKey, key_id: keyId },
      ipHash: options.ipHash,
    });
    return { api_key: apiKey };
  });
}

interface KeyCheckContext {
  service: ModelServiceRow;
  endpoints: ServiceEndpointView[];
  modelName: string;
}

async function buildKeyCheckContext(
  db: Database,
  userId: string,
  service: ModelServiceRow,
): Promise<KeyCheckContext> {
  const endpointRows = await loadServiceEndpoints(db, service.id);
  const endpoints = resolveServiceEndpointViews(service.baseUrl, endpointRows);
  const [chatModel] = await db
    .select({ name: models.name })
    .from(models)
    .where(
      and(
        eq(models.userId, userId),
        eq(models.serviceId, service.id),
        eq(models.modelType, 'chat'),
        eq(models.enabled, true),
        isNull(models.deletedAt),
      ),
    )
    .orderBy(asc(models.createdAt), asc(models.id))
    .limit(1);
  return { service, endpoints, modelName: chatModel?.name ?? 'ping' };
}

async function probeServiceKey(
  context: KeyCheckContext,
  ciphertext: string,
  signal?: AbortSignal,
): Promise<ModelServiceKeyCheckResultDto> {
  try {
    const target = selectDefaultChatEndpoint(context.endpoints);
    if (!target) {
      throw modelConfigInvalid(endpointSelectionErrorMessage('chat'));
    }
    if (!isEndpointProtocolReady(target.type)) {
      throw modelConfigInvalid(endpointProtocolNotAdaptedMessage(target.type));
    }
    const apiKey = decryptApiKey(ciphertext);
    const outcome = await testProviderConnection({
      baseUrl: target.base_url,
      apiKey,
      modelName: context.modelName,
      modelType: 'chat',
      providerKey: context.service.providerKey,
      endpointType: target.type,
      timeoutMs: context.service.requestTimeoutSeconds
        ? context.service.requestTimeoutSeconds * 1000
        : undefined,
      extraHeaders: normalizeCustomHeaders(context.service.customHeaders),
      signal,
    });
    return {
      ok: outcome.ok,
      latency_ms: outcome.latency_ms,
      error_code: outcome.error_code ?? null,
      message: outcome.message,
    };
  } catch (error) {
    const isConfigError = error instanceof AppError && error.code === 'MODEL_CONFIG_INVALID';
    return {
      ok: false,
      latency_ms: 0,
      error_code: isConfigError ? 'MODEL_CONFIG_INVALID' : 'ENCRYPTION_FAILED',
      message: isConfigError ? error.message : '密钥解密失败，请重新保存 API Key',
    };
  }
}

/** Checks one key (enabled or disabled) without persisting last-test or usage state. */
export async function checkModelServiceKey(
  userId: string,
  serviceId: string,
  keyId: string,
  options: { signal?: AbortSignal } = {},
): Promise<ModelServiceKeyCheckResultDto> {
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
  const [key] = await db
    .select()
    .from(modelServiceKeys)
    .where(and(eq(modelServiceKeys.id, keyId), eq(modelServiceKeys.serviceId, serviceId)))
    .limit(1);
  if (!key) {
    throw modelKeyNotFound();
  }
  const context = await buildKeyCheckContext(db, userId, service);
  return probeServiceKey(context, key.apiKeyCiphertext, options.signal);
}

/** Checks every key of a service in list order; a failed key does not stop the rest. */
export async function checkAllModelServiceKeys(
  userId: string,
  serviceId: string,
  options: { signal?: AbortSignal } = {},
): Promise<ModelServiceKeyCheckAllDto> {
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
  const keys = await db
    .select()
    .from(modelServiceKeys)
    .where(eq(modelServiceKeys.serviceId, serviceId))
    .orderBy(asc(modelServiceKeys.createdAt), asc(modelServiceKeys.id));
  if (keys.length === 0) {
    throw modelConfigInvalid('该服务商尚未配置 API 密钥，请先在密钥列表新增密钥');
  }
  const context = await buildKeyCheckContext(db, userId, service);
  const results: ModelServiceKeyCheckAllItemDto[] = [];
  for (const key of keys) {
    const result = await probeServiceKey(context, key.apiKeyCiphertext, options.signal);
    results.push({ key_id: key.id, ...result });
  }
  return { results };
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
 * Tries the enabled keys in order for a provider-list call; only upstream
 * 401/429 rotate, any other failure stops immediately, and exhausting every
 * key returns the original (first key) outcome.
 */
async function listProviderModelsWithRotation(
  apiKeys: readonly string[],
  target: Omit<Parameters<typeof listProviderModels>[0], 'apiKey'>,
): Promise<ProviderModelsOutcome> {
  let originalOutcome: ProviderModelsOutcome | null = null;
  for (const apiKey of apiKeys) {
    const outcome = await listProviderModels({ ...target, apiKey });
    if (outcome.ok) return outcome;
    originalOutcome ??= outcome;
    if (!isKeyRotationStatus(outcome.http_status)) return outcome;
  }
  return originalOutcome as ProviderModelsOutcome;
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
  const keyCiphertexts = await loadEnabledKeyCiphertexts(db, service);
  if (keyCiphertexts.length === 0) {
    throw modelConfigInvalid('该服务商尚未配置 API 密钥，请先新增密钥再拉取模型');
  }
  const endpointRows = await loadServiceEndpoints(db, serviceId);
  const endpoints = resolveServiceEndpointViews(service.baseUrl, endpointRows);
  const target = selectDefaultChatEndpoint(endpoints);
  if (!target) {
    throw modelConfigInvalid('该服务商尚未配置对话端点，无法拉取模型');
  }
  if (!isEndpointProtocolReady(target.type)) {
    throw modelConfigInvalid(endpointProtocolNotAdaptedMessage(target.type));
  }
  const apiKeys = resolveServiceKeys(keyCiphertexts, target.type);
  const outcome = await listProviderModelsWithRotation(apiKeys, {
    baseUrl: target.base_url,
    providerKey: service.providerKey,
    endpointType: target.type,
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
        if (!isUniqueConstraintViolation(error, ['models_service_name_unique'])) {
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
  knowledge_bases: Array<{ id: string; name: string }>;
  retrieval_settings: RetrievalModelReferenceFlags;
}

/** Lists the knowledge bases that currently prevent deleting or disabling one model. */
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
    knowledge_bases: kbRows.map((row) => ({ id: row.id, name: row.name })),
    retrieval_settings: await getRetrievalModelReferenceFlags(db, userId, [modelId]),
  };
}

export interface ModelServiceReferenceDto {
  knowledge_bases: Array<{ id: string; name: string }>;
  retrieval_settings: RetrievalModelReferenceFlags;
}

/**
 * Lists the knowledge bases that currently prevent a service from being disabled
 * or deleted because they pin one of its models.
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
    return {
      knowledge_bases: [],
      retrieval_settings: { rerank_model: false, extension_model: false },
    };
  }
  const kbRows = await db
    .select({ id: knowledgeBases.id, name: knowledgeBases.name })
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.userId, userId),
        isNull(knowledgeBases.deletedAt),
        or(
          inArray(knowledgeBases.embeddingModelId, modelIds),
          sql`${knowledgeBases.settingsJson}->>'dataset_text_model_id' IN (${sql.join(
            modelIds.map((id) => sql`${id}`),
            sql`, `,
          )})`,
          sql`${knowledgeBases.settingsJson}->>'dataset_image_model_id' IN (${sql.join(
            modelIds.map((id) => sql`${id}`),
            sql`, `,
          )})`,
        ),
      ),
    )
    .orderBy(asc(knowledgeBases.name));
  return {
    knowledge_bases: kbRows.map((row) => ({ id: row.id, name: row.name })),
    retrieval_settings: await getRetrievalModelReferenceFlags(db, userId, modelIds),
  };
}

export interface ResolvedModelConfig {
  model_id: string;
  model_name: string;
  model_type: ModelType;
  embedding_dimension: number | null;
  embedding_dimensions_supported: boolean | null;
  capabilities: ModelCapabilities;
  service_id: string;
  provider_key: string;
  display_name: string;
  /** 按模型类型选中的端点路由结果（对话=默认对话端点，嵌入/重排=OpenAI Chat 端点）。 */
  endpoint_id: string | null;
  endpoint_type: ModelEndpointType;
  base_url: string;
  /** 主密钥（第一把启用密钥），保留供单 Key 调用方兼容使用。 */
  api_key: string;
  /** 按启用顺序排列的全部可用密钥；运行时在 401/429 时依次切换。 */
  api_keys: string[];
  request_timeout_seconds: number | null;
  stream_enabled: boolean;
  custom_headers: Record<string, string>;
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
      embeddingDimension: models.embeddingDimension,
      embeddingDimensionsSupported: models.embeddingDimensionsSupported,
      capabilitiesJson: models.capabilitiesJson,
      serviceId: modelServices.id,
      providerKey: modelServices.providerKey,
      displayName: modelServices.displayName,
      baseUrl: modelServices.baseUrl,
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
      message: '所选模型不可用，请检查模型服务配置',
      status: 503,
    });
  }
  const endpointRows = await loadServiceEndpoints(getDb(), row.serviceId);
  const endpoints = resolveServiceEndpointViews(row.baseUrl, endpointRows);
  const target = selectEndpointForModelType(expectedType, endpoints);
  if (!target) {
    throw modelConfigInvalid(endpointSelectionErrorMessage(expectedType));
  }
  const keyCiphertexts = await loadEnabledKeyCiphertexts(getDb(), {
    id: row.serviceId,
    apiKeyCiphertext: row.apiKeyCiphertext,
  });
  const apiKeys = resolveServiceKeys(keyCiphertexts, target.type);
  return {
    model_id: row.modelId,
    model_name: row.modelName,
    model_type: row.modelType as ModelType,
    embedding_dimension: row.embeddingDimension ?? null,
    embedding_dimensions_supported: row.embeddingDimensionsSupported ?? null,
    capabilities: normalizeCapabilities(row.capabilitiesJson),
    service_id: row.serviceId,
    provider_key: row.providerKey,
    display_name: row.displayName,
    endpoint_id: target.id,
    endpoint_type: target.type,
    base_url: target.base_url,
    api_key: apiKeys[0] as string,
    api_keys: apiKeys,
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
 * Decrypts every enabled service key in order and enforces the endpoint protocol
 * boundary: empty key list or a not-yet-adapted endpoint protocol raise a clear
 * config error instead of silently calling the wrong wire format.
 */
function resolveServiceKeys(ciphertexts: string[], endpointType: ModelEndpointType): string[] {
  if (!isEndpointProtocolReady(endpointType)) {
    throw modelConfigInvalid(endpointProtocolNotAdaptedMessage(endpointType));
  }
  if (ciphertexts.length === 0) {
    throw modelConfigInvalid('该服务商尚未配置 API 密钥，请先在密钥列表新增密钥');
  }
  return ciphertexts.map((ciphertext) => decryptApiKey(ciphertext));
}

/**
 * Tries enabled keys in order for a connection probe; only upstream 401/429
 * rotate, other failures stop immediately, and exhausting every key returns the
 * original (first key) outcome.
 */
async function testProviderConnectionWithRotation(
  apiKeys: readonly string[],
  target: Omit<Parameters<typeof testProviderConnection>[0], 'apiKey'>,
): Promise<ProviderConnectionOutcome> {
  let originalOutcome: ProviderConnectionOutcome | null = null;
  for (const apiKey of apiKeys) {
    const outcome = await testProviderConnection({ ...target, apiKey });
    if (outcome.ok) return outcome;
    originalOutcome ??= outcome;
    if (!isKeyRotationStatus(outcome.http_status)) return outcome;
  }
  return originalOutcome as ProviderConnectionOutcome;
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
      const typeLabel =
        input.model_type === 'chat'
          ? '对话'
          : input.model_type === 'embedding'
            ? 'Embedding'
            : '重排';
      throw modelNotFound(`该服务商下没有已启用的${typeLabel}模型`);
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
  const endpointRows = await loadServiceEndpoints(db, serviceId);

  let result: ConnectionTestResultDto;
  try {
    const endpoints = resolveServiceEndpointViews(service.baseUrl, endpointRows);
    const target = selectEndpointForModelType(model.modelType, endpoints);
    if (!target) {
      throw modelConfigInvalid(endpointSelectionErrorMessage(model.modelType));
    }
    const keyCiphertexts = await loadEnabledKeyCiphertexts(db, service);
    const apiKeys = resolveServiceKeys(keyCiphertexts, target.type);
    const outcome = await testProviderConnectionWithRotation(apiKeys, {
      baseUrl: target.base_url,
      modelName: model.name,
      modelType: model.modelType as ModelType,
      providerKey: service.providerKey,
      endpointType: target.type,
      embeddingDimension: model.embeddingDimension ?? null,
      embeddingDimensionsSupported: model.embeddingDimensionsSupported ?? null,
      timeoutMs: service.requestTimeoutSeconds ? service.requestTimeoutSeconds * 1000 : undefined,
      extraHeaders: normalizeCustomHeaders(service.customHeaders),
      signal: options.signal,
    });
    result = {
      ok: outcome.ok,
      latency_ms: outcome.latency_ms,
      error_code: outcome.error_code,
      message: outcome.message,
    };
    if (
      outcome.ok &&
      typeof outcome.embedding_dimension === 'number' &&
      model.embeddingDimension == null
    ) {
      await db
        .update(models)
        .set({ embeddingDimension: outcome.embedding_dimension })
        .where(
          and(
            eq(models.id, model.id),
            eq(models.userId, userId),
            isNull(models.embeddingDimension),
          ),
        );
    }
  } catch (error) {
    // 端点未适配/未配置等配置类错误保留明确错误码；其余按历史口径统一记为 ENCRYPTION_FAILED。
    const isConfigError = error instanceof AppError && error.code === 'MODEL_CONFIG_INVALID';
    result = {
      ok: false,
      latency_ms: 0,
      error_code: isConfigError ? 'MODEL_CONFIG_INVALID' : 'ENCRYPTION_FAILED',
      message: isConfigError ? error.message : '密钥解密失败，请重新保存 API Key',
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
