import 'server-only';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { modelServices, models, userRetrievalSettings } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';

/** The 11 application-level retrieval fields (FastGPT-aligned camelCase names). */
export const RETRIEVAL_SETTINGS_FIELDS = [
  'searchMode',
  'embeddingWeight',
  'usingReRank',
  'rerankModelId',
  'rerankWeight',
  'rerankCandidateNum',
  'similarity',
  'limit',
  'usingExtensionQuery',
  'extensionModelId',
  'extensionBg',
] as const;

export type RetrievalSearchMode = 'local' | 'embedding' | 'mixed';

export interface RetrievalSettingsDto {
  searchMode: RetrievalSearchMode;
  embeddingWeight: number;
  usingReRank: boolean;
  rerankModelId: string | null;
  rerankWeight: number;
  rerankCandidateNum: number;
  similarity: number;
  /** Maximum tokens of retrieved citation material kept in the chat prompt. */
  limit: number;
  usingExtensionQuery: boolean;
  extensionModelId: string | null;
  extensionBg: string;
}

export type UpdateRetrievalSettingsInput = Partial<RetrievalSettingsDto>;

export interface RetrievalRagDefaultsSource {
  hybridVectorWeight: number;
  rerankEnabled: boolean;
  rerankCandidateLimit: number;
  similarityThreshold: number;
  queryRewriteEnabled: boolean;
}

type RetrievalTx = Parameters<Parameters<ReturnType<typeof getDb>['transaction']>[0]>[0];

const searchModeSchema = z.enum(['local', 'embedding', 'mixed']);
const embeddingWeightSchema = z.number().min(0.1).max(0.9);
const rerankWeightSchema = z.number().min(0.1).max(1);
const rerankCandidateNumSchema = z.number().int().min(10).max(100);
const similaritySchema = z.number().min(0).max(1);
const limitSchema = z.number().int().min(100).max(20000);
const extensionBgSchema = z
  .string()
  .max(2000)
  .transform((value) => value.trim())
  .refine((value) => value.length <= 2000, { message: '最多 2000 个字符' });
const nullableModelIdSchema = z.union([z.string().uuid(), z.null()]);

const FIELD_SCHEMAS: { [K in keyof RetrievalSettingsDto]: z.ZodType<RetrievalSettingsDto[K]> } = {
  searchMode: searchModeSchema,
  embeddingWeight: embeddingWeightSchema,
  usingReRank: z.boolean(),
  rerankModelId: nullableModelIdSchema,
  rerankWeight: rerankWeightSchema,
  rerankCandidateNum: rerankCandidateNumSchema,
  similarity: similaritySchema,
  limit: limitSchema,
  usingExtensionQuery: z.boolean(),
  extensionModelId: nullableModelIdSchema,
  extensionBg: extensionBgSchema,
};

interface ValidationIssue {
  field: string;
  message: string;
}

function validationError(issues: ValidationIssue[]): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message: '请求参数校验失败',
    status: 400,
    details: { issues },
  });
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Effective defaults when the user has no saved retrieval row (falls back to config.rag). */
export function resolveRetrievalDefaults(rag: RetrievalRagDefaultsSource): RetrievalSettingsDto {
  return {
    searchMode: 'mixed',
    embeddingWeight: clamp(rag.hybridVectorWeight, 0.1, 0.9),
    usingReRank: rag.rerankEnabled,
    rerankModelId: null,
    rerankWeight: 1,
    rerankCandidateNum: Math.round(clamp(rag.rerankCandidateLimit, 10, 100)),
    similarity: clamp(rag.similarityThreshold, 0, 1),
    limit: 5000,
    usingExtensionQuery: rag.queryRewriteEnabled,
    extensionModelId: null,
    extensionBg: '',
  };
}

/** Parses a strict partial retrieval-settings update; unknown/out-of-range fields reject all. */
export function parseUpdateRetrievalSettingsBody(raw: unknown): UpdateRetrievalSettingsInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const value = raw as Record<string, unknown>;
  const allowed: readonly string[] = RETRIEVAL_SETTINGS_FIELDS;
  const unknownKeys = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknownKeys.length > 0) {
    throw validationError(unknownKeys.map((field) => ({ field, message: '不允许的字段' })));
  }
  if (Object.keys(value).length === 0) {
    throw validationError([{ field: '', message: '至少需要提供一个可更新字段' }]);
  }
  const issues: ValidationIssue[] = [];
  const result: UpdateRetrievalSettingsInput = {};
  for (const field of RETRIEVAL_SETTINGS_FIELDS) {
    if (!(field in value)) continue;
    const parsed = FIELD_SCHEMAS[field].safeParse(value[field]);
    if (!parsed.success) {
      issues.push({
        field,
        message: parsed.error.issues[0]?.message ?? '字段值不合法',
      });
      continue;
    }
    (result as Record<string, unknown>)[field] = parsed.data;
  }
  if (issues.length > 0) {
    throw validationError(issues);
  }
  return result;
}

function toRetrievalSettingsDto(
  row: typeof userRetrievalSettings.$inferSelect,
): RetrievalSettingsDto {
  return {
    searchMode: row.searchMode as RetrievalSearchMode,
    embeddingWeight: row.embeddingWeight,
    usingReRank: row.usingRerank,
    rerankModelId: row.rerankModelId ?? null,
    rerankWeight: row.rerankWeight,
    rerankCandidateNum: row.rerankCandidateNum,
    similarity: row.similarity,
    limit: row.limitTokens,
    usingExtensionQuery: row.usingExtensionQuery,
    extensionModelId: row.extensionModelId ?? null,
    extensionBg: row.extensionBg,
  };
}

async function assertModelAssignable(
  tx: RetrievalTx,
  userId: string,
  modelId: string,
  expectedType: 'rerank' | 'chat',
  invalidMessage: string,
): Promise<void> {
  const [model] = await tx
    .select({
      modelType: models.modelType,
      enabled: models.enabled,
      serviceStatus: modelServices.status,
      serviceDeletedAt: modelServices.deletedAt,
    })
    .from(models)
    .innerJoin(
      modelServices,
      and(eq(models.serviceId, modelServices.id), eq(modelServices.userId, models.userId)),
    )
    .where(and(eq(models.id, modelId), eq(models.userId, userId), isNull(models.deletedAt)))
    .limit(1);
  if (!model) {
    throw new AppError({
      code: 'MODEL_NOT_FOUND',
      message: '模型不存在或不属于当前用户',
      status: 404,
    });
  }
  if (
    model.modelType !== expectedType ||
    !model.enabled ||
    model.serviceStatus !== 'active' ||
    model.serviceDeletedAt !== null
  ) {
    throw new AppError({
      code: 'MODEL_CONFIG_INVALID',
      message: invalidMessage,
      status: 400,
    });
  }
}

function buildRowValuesFromInput(
  defaults: RetrievalSettingsDto,
  input: UpdateRetrievalSettingsInput,
): Omit<typeof userRetrievalSettings.$inferInsert, 'userId' | 'updatedAt'> {
  return {
    searchMode: input.searchMode ?? defaults.searchMode,
    embeddingWeight: input.embeddingWeight ?? defaults.embeddingWeight,
    usingRerank: input.usingReRank ?? defaults.usingReRank,
    rerankModelId: input.rerankModelId ?? defaults.rerankModelId,
    rerankWeight: input.rerankWeight ?? defaults.rerankWeight,
    rerankCandidateNum: input.rerankCandidateNum ?? defaults.rerankCandidateNum,
    similarity: input.similarity ?? defaults.similarity,
    limitTokens: input.limit ?? defaults.limit,
    usingExtensionQuery: input.usingExtensionQuery ?? defaults.usingExtensionQuery,
    extensionModelId: input.extensionModelId ?? defaults.extensionModelId,
    extensionBg: input.extensionBg ?? defaults.extensionBg,
  };
}

/** Returns the effective retrieval settings: saved row or config.rag-backed defaults. */
export async function getRetrievalSettings(userId: string): Promise<RetrievalSettingsDto> {
  const [row] = await getDb()
    .select()
    .from(userRetrievalSettings)
    .where(eq(userRetrievalSettings.userId, userId))
    .limit(1);
  if (!row) {
    return resolveRetrievalDefaults(getServerConfig().rag);
  }
  return toRetrievalSettingsDto(row);
}

/** Runtime helper used by chat/search retrieval to read application-level settings. */
export async function getEffectiveRetrievalSettings(userId: string): Promise<RetrievalSettingsDto> {
  return getRetrievalSettings(userId);
}

export async function updateRetrievalSettings(
  userId: string,
  input: UpdateRetrievalSettingsInput,
): Promise<RetrievalSettingsDto> {
  const defaults = resolveRetrievalDefaults(getServerConfig().rag);
  const result = await getDb().transaction(async (tx) => {
    if (input.rerankModelId) {
      await assertModelAssignable(
        tx,
        userId,
        input.rerankModelId,
        'rerank',
        '检索配置只能引用已启用的重排模型',
      );
    }
    if (input.extensionModelId) {
      await assertModelAssignable(
        tx,
        userId,
        input.extensionModelId,
        'chat',
        '问题优化只能引用已启用的对话模型',
      );
    }
    const [existing] = await tx
      .select()
      .from(userRetrievalSettings)
      .where(eq(userRetrievalSettings.userId, userId))
      .limit(1)
      .for('update');
    if (!existing) {
      const [created] = await tx
        .insert(userRetrievalSettings)
        .values({ userId, ...buildRowValuesFromInput(defaults, input) })
        .returning();
      if (!created) {
        throw new Error('Retrieval settings insert returned no row');
      }
      return toRetrievalSettingsDto(created);
    }
    const updates: Partial<typeof userRetrievalSettings.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (input.searchMode !== undefined) updates.searchMode = input.searchMode;
    if (input.embeddingWeight !== undefined) updates.embeddingWeight = input.embeddingWeight;
    if (input.usingReRank !== undefined) updates.usingRerank = input.usingReRank;
    if (input.rerankModelId !== undefined) updates.rerankModelId = input.rerankModelId;
    if (input.rerankWeight !== undefined) updates.rerankWeight = input.rerankWeight;
    if (input.rerankCandidateNum !== undefined) {
      updates.rerankCandidateNum = input.rerankCandidateNum;
    }
    if (input.similarity !== undefined) updates.similarity = input.similarity;
    if (input.limit !== undefined) updates.limitTokens = input.limit;
    if (input.usingExtensionQuery !== undefined) {
      updates.usingExtensionQuery = input.usingExtensionQuery;
    }
    if (input.extensionModelId !== undefined) {
      updates.extensionModelId = input.extensionModelId;
    }
    if (input.extensionBg !== undefined) updates.extensionBg = input.extensionBg;
    const [updated] = await tx
      .update(userRetrievalSettings)
      .set(updates)
      .where(eq(userRetrievalSettings.userId, userId))
      .returning();
    if (!updated) {
      throw new Error('Retrieval settings update returned no row');
    }
    return toRetrievalSettingsDto(updated);
  });
  getLogger().info({
    event: 'settings.retrieval_updated',
    msg: 'retrieval settings updated',
    fields: Object.keys(input).sort(),
  });
  return result;
}
