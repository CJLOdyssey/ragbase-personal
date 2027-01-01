import 'server-only';
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb, type Database } from '@/lib/db/client';
import {
  chatSessions,
  chunks,
  collections,
  documents,
  importJobs,
  knowledgeBases,
  models,
  modelServices,
  users,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { isUniqueConstraintViolation } from '@/lib/db/errors';
import { getLogger } from '@/lib/logger';
import type {
  CollectionDto,
  CreateCollectionInput,
  CreateKnowledgeBaseInput,
  KnowledgeBaseDto,
  KnowledgeBaseListQuery,
  KnowledgeBaseStatus,
  PaginationDto,
  UpdateCollectionPatch,
  UpdateKnowledgeBasePatch,
} from './validation';
import { buildLikeContainsPattern } from './validation';
import { SETTINGS_IMAGE_MODEL_KEY, SETTINGS_TEXT_MODEL_KEY } from './settings_keys';

type KnowledgeTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

interface KnowledgeBaseRow {
  id: string;
  name: string;
  description: string | null;
  embeddingModelId: string | null;
  status: string;
  settingsJson: unknown;
  deletedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  documentCount: number;
  chunkCount: number;
  trainingDocumentCount: number;
}

type CollectionRow = typeof collections.$inferSelect;

const kbSelection = {
  id: knowledgeBases.id,
  name: knowledgeBases.name,
  description: knowledgeBases.description,
  embeddingModelId: knowledgeBases.embeddingModelId,
  status: knowledgeBases.status,
  settingsJson: knowledgeBases.settingsJson,
  deletedAt: knowledgeBases.deletedAt,
  createdAt: knowledgeBases.createdAt,
  updatedAt: knowledgeBases.updatedAt,
  documentCount: sql<number>`(
    SELECT count(*)::int FROM documents d
    WHERE d.kb_id = knowledge_bases.id
      AND d.user_id = knowledge_bases.user_id
      AND d.deleted_at IS NULL
  )`,
  chunkCount: sql<number>`(
    SELECT count(*)::int FROM chunks c
    WHERE c.kb_id = knowledge_bases.id
      AND c.user_id = knowledge_bases.user_id
      AND c.deleted_at IS NULL
      AND c.enabled = true
      AND NOT (
        COALESCE(c.metadata_json->>'auto_index_kind', '') IN ('question', 'summary', 'custom')
        AND COALESCE(c.metadata_json->>'auto_index_source_chunk', '') ~ '^[0-9]+$'
      )
  )`,
  trainingDocumentCount: sql<number>`(
    SELECT count(*)::int FROM documents d
    WHERE d.kb_id = knowledge_bases.id
      AND d.user_id = knowledge_bases.user_id
      AND d.deleted_at IS NULL
      AND d.status IN ('pending', 'processing')
  )`,
};

const activeKbCondition = (userId: string) =>
  and(
    eq(knowledgeBases.userId, userId),
    eq(knowledgeBases.status, 'active'),
    isNull(knowledgeBases.deletedAt),
  );

const activeCollectionCondition = (userId: string) =>
  and(eq(collections.userId, userId), isNull(collections.deletedAt));

function kbNotFound(): AppError {
  return new AppError({
    code: 'KB_NOT_FOUND',
    message: '知识库不存在或已删除',
    status: 404,
  });
}

function kbNameConflict(): AppError {
  return new AppError({
    code: 'KB_NAME_CONFLICT',
    message: '该名称已被其他知识库使用，请更换名称',
    status: 409,
  });
}

function collectionNotFound(): AppError {
  return new AppError({
    code: 'COLLECTION_NOT_FOUND',
    message: '文件夹不存在或已删除',
    status: 404,
  });
}

function collectionNameConflict(): AppError {
  return new AppError({
    code: 'COLLECTION_NAME_CONFLICT',
    message: '同一目录下已存在同名文件夹',
    status: 409,
  });
}

function kbLimitExceeded(limit: number, used: number): AppError {
  return new AppError({
    code: 'KB_LIMIT_EXCEEDED',
    message: `知识库数量已达上限（${limit} 个）`,
    status: 409,
    details: { resource: 'knowledge_bases', limit, used },
  });
}

function normalizeSettings(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** Maps a knowledge base row and computed counts to the public API shape. */
export function toKnowledgeBaseDto(row: KnowledgeBaseRow): KnowledgeBaseDto {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    embedding_model_id: row.embeddingModelId ?? null,
    status: row.status as KnowledgeBaseStatus,
    deleted_at: row.deletedAt ? row.deletedAt.toISOString() : null,
    document_count: Number(row.documentCount ?? 0),
    chunk_count: Number(row.chunkCount ?? 0),
    training_document_count: Number(row.trainingDocumentCount ?? 0),
    settings: normalizeSettings(row.settingsJson),
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

/** Maps a collection row to the public API shape. */
export function toCollectionDto(row: CollectionRow): CollectionDto {
  return {
    id: row.id,
    kb_id: row.kbId,
    parent_id: row.parentId ?? null,
    name: row.name,
    created_at: row.createdAt.toISOString(),
    updated_at: row.updatedAt.toISOString(),
  };
}

async function lockUser(tx: KnowledgeTransaction, userId: string): Promise<void> {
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

async function lockActiveKnowledgeBase(
  tx: KnowledgeTransaction,
  userId: string,
  kbId: string,
): Promise<void> {
  const [kb] = await tx
    .select({ id: knowledgeBases.id })
    .from(knowledgeBases)
    .where(and(eq(knowledgeBases.id, kbId), activeKbCondition(userId)))
    .limit(1)
    .for('update');
  if (!kb) {
    throw kbNotFound();
  }
}

/** Settings keys storing the per-knowledge-base text / image understanding models. */
export { SETTINGS_IMAGE_MODEL_KEY, SETTINGS_TEXT_MODEL_KEY } from './settings_keys';

const UUID_SETTING_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Reads a model id out of the free-form settings object; rejects malformed ids. */
export function readSettingsModelId(
  settings: Record<string, unknown> | null | undefined,
  key: string,
): string | null {
  const raw = settings?.[key];
  if (raw === undefined || raw === null || raw === '') return null;
  if (typeof raw !== 'string' || !UUID_SETTING_PATTERN.test(raw)) {
    throw new AppError({
      code: 'VALIDATION_FAILED',
      message: `${key} 必须是合法的模型 ID`,
      status: 400,
    });
  }
  return raw.toLowerCase();
}

async function assertModelTypeAssignable(
  tx: KnowledgeTransaction,
  userId: string,
  modelId: string,
  expectedType: 'embedding' | 'chat' | 'image',
  invalidMessage: string,
): Promise<void> {
  const [model] = await tx
    .select({
      id: models.id,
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

async function assertEmbeddingModelAssignable(
  tx: KnowledgeTransaction,
  userId: string,
  modelId: string,
): Promise<void> {
  await assertModelTypeAssignable(
    tx,
    userId,
    modelId,
    'embedding',
    '知识库只能引用已启用的 Embedding 模型',
  );
}

/** Validates the text / image understanding models referenced by a knowledge base. */
async function assertKbUnderstandingModels(
  tx: KnowledgeTransaction,
  userId: string,
  settings: Record<string, unknown> | null | undefined,
): Promise<void> {
  const textModelId = readSettingsModelId(settings, SETTINGS_TEXT_MODEL_KEY);
  if (textModelId) {
    await assertModelTypeAssignable(
      tx,
      userId,
      textModelId,
      'chat',
      '文本理解模型只能引用已启用的对话模型',
    );
  }
  const imageModelId = readSettingsModelId(settings, SETTINGS_IMAGE_MODEL_KEY);
  if (imageModelId) {
    await assertModelTypeAssignable(
      tx,
      userId,
      imageModelId,
      'image',
      '图片理解模型只能引用已启用的图片模型',
    );
  }
}

async function selectActiveKnowledgeBaseDto(
  tx: KnowledgeTransaction,
  userId: string,
  kbId: string,
): Promise<KnowledgeBaseDto> {
  const [row] = await tx
    .select(kbSelection)
    .from(knowledgeBases)
    .where(and(eq(knowledgeBases.id, kbId), activeKbCondition(userId)))
    .limit(1);
  if (!row) {
    throw kbNotFound();
  }
  return toKnowledgeBaseDto(row);
}

function knowledgeBaseOrderBy(sort: KnowledgeBaseListQuery['sort']) {
  switch (sort) {
    case 'updated_asc':
      return [asc(knowledgeBases.updatedAt), asc(knowledgeBases.id)];
    case 'created_desc':
      return [desc(knowledgeBases.createdAt), desc(knowledgeBases.id)];
    case 'created_asc':
      return [asc(knowledgeBases.createdAt), asc(knowledgeBases.id)];
    case 'name_asc':
      return [asc(knowledgeBases.name), asc(knowledgeBases.id)];
    case 'name_desc':
      return [desc(knowledgeBases.name), desc(knowledgeBases.id)];
    case 'updated_desc':
    default:
      return [desc(knowledgeBases.updatedAt), desc(knowledgeBases.id)];
  }
}

/**
 * Lists the current user's active knowledge bases with offset pagination.
 *
 * Deleted and deleting rows are intentionally excluded; the recycle bin has its
 * own endpoint. Search is a literal case-insensitive substring match on name.
 */
export async function listKnowledgeBases(
  userId: string,
  query: KnowledgeBaseListQuery,
): Promise<{ items: KnowledgeBaseDto[]; pagination: PaginationDto }> {
  const db = getDb();
  const conditions = [activeKbCondition(userId)];
  if (query.q) {
    conditions.push(
      sql`${knowledgeBases.name} ILIKE ${buildLikeContainsPattern(query.q)} ESCAPE '!'`,
    );
  }
  const where = and(...conditions);
  const [totalRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(knowledgeBases)
    .where(where);
  const total = Number(totalRow?.total ?? 0);
  const rows = await db
    .select(kbSelection)
    .from(knowledgeBases)
    .where(where)
    .orderBy(...knowledgeBaseOrderBy(query.sort ?? 'updated_desc'))
    .limit(query.page_size)
    .offset((query.page - 1) * query.page_size);
  return {
    items: rows.map(toKnowledgeBaseDto),
    pagination: {
      page: query.page,
      page_size: query.page_size,
      total,
      has_more: query.page * query.page_size < total,
    },
  };
}

/** Returns one active knowledge base owned by the current user, or 404. */
export async function getKnowledgeBase(userId: string, kbId: string): Promise<KnowledgeBaseDto> {
  return getDb().transaction((tx) => selectActiveKnowledgeBaseDto(tx, userId, kbId));
}

/**
 * Lists soft-deleted knowledge bases for the recycle bin, newest first.
 *
 * `deleting` rows are excluded because their purge has already been accepted
 * and they can no longer be restored or selected again.
 */
export async function listDeletedKnowledgeBases(
  userId: string,
  limit: number,
): Promise<KnowledgeBaseDto[]> {
  const rows = await getDb()
    .select(kbSelection)
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.userId, userId),
        eq(knowledgeBases.status, 'deleted'),
        isNotNull(knowledgeBases.deletedAt),
      ),
    )
    .orderBy(desc(knowledgeBases.deletedAt), desc(knowledgeBases.id))
    .limit(limit);
  return rows.map(toKnowledgeBaseDto);
}

/**
 * Creates a knowledge base after enforcing the per-user active quota and name
 * uniqueness. The user row lock serializes concurrent creates for one account.
 */
export async function createKnowledgeBase(
  userId: string,
  input: CreateKnowledgeBaseInput,
): Promise<KnowledgeBaseDto> {
  const maxKbs = getServerConfig().quota.maxKbs;
  try {
    return await getDb().transaction(async (tx) => {
      await lockUser(tx, userId);
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(knowledgeBases)
        .where(activeKbCondition(userId));
      const used = Number(countRow?.count ?? 0);
      if (used >= maxKbs) {
        throw kbLimitExceeded(maxKbs, used);
      }
      await assertEmbeddingModelAssignable(tx, userId, input.embedding_model_id);
      await assertKbUnderstandingModels(tx, userId, input.settings);
      const [duplicate] = await tx
        .select({ id: knowledgeBases.id })
        .from(knowledgeBases)
        .where(
          and(activeKbCondition(userId), sql`lower(${knowledgeBases.name}) = lower(${input.name})`),
        )
        .limit(1);
      if (duplicate) {
        throw kbNameConflict();
      }
      const [inserted] = await tx
        .insert(knowledgeBases)
        .values({
          userId,
          name: input.name,
          description: input.description,
          embeddingModelId: input.embedding_model_id,
          settingsJson: input.settings,
        })
        .returning({ id: knowledgeBases.id });
      if (!inserted) {
        throw new Error('Failed to create knowledge base');
      }
      return selectActiveKnowledgeBaseDto(tx, userId, inserted.id);
    });
  } catch (error) {
    if (isUniqueConstraintViolation(error, ['knowledge_bases_user_name_unique'])) {
      throw kbNameConflict();
    }
    throw error;
  }
}

/**
 * Applies a validated PATCH to one active knowledge base owned by the user.
 *
 * The knowledge base row is locked during read-modify-write; name conflicts are
 * checked explicitly and also guarded by the partial unique index.
 */
export async function updateKnowledgeBase(
  userId: string,
  kbId: string,
  patch: UpdateKnowledgeBasePatch,
): Promise<KnowledgeBaseDto> {
  let embeddingModelChanged = false;
  try {
    const result = await getDb().transaction(async (tx) => {
      await lockUser(tx, userId);
      const [existing] = await tx
        .select({ id: knowledgeBases.id, embeddingModelId: knowledgeBases.embeddingModelId })
        .from(knowledgeBases)
        .where(and(eq(knowledgeBases.id, kbId), activeKbCondition(userId)))
        .limit(1)
        .for('update');
      if (!existing) {
        throw kbNotFound();
      }
      const switchingEmbeddingModel =
        patch.embedding_model_id !== undefined &&
        patch.embedding_model_id !== existing.embeddingModelId;
      if (patch.embedding_model_id !== undefined) {
        await assertEmbeddingModelAssignable(tx, userId, patch.embedding_model_id);
      }
      if (switchingEmbeddingModel) {
        const [trainingRow] = await tx
          .select({ count: sql<number>`count(*)::int` })
          .from(documents)
          .where(
            and(
              eq(documents.userId, userId),
              eq(documents.kbId, kbId),
              isNull(documents.deletedAt),
              inArray(documents.status, ['pending', 'processing']),
            ),
          );
        const trainingCount = Number(trainingRow?.count ?? 0);
        if (trainingCount > 0) {
          throw new AppError({
            code: 'KB_TRAINING_IN_PROGRESS',
            message: '知识库有训练中或正在重建的索引，暂时无法切换索引模型',
            status: 409,
            details: { training_document_count: trainingCount },
          });
        }
      }
      if (patch.settings !== undefined) {
        await assertKbUnderstandingModels(tx, userId, patch.settings);
      }
      if (patch.name !== undefined) {
        const [duplicate] = await tx
          .select({ id: knowledgeBases.id })
          .from(knowledgeBases)
          .where(
            and(
              activeKbCondition(userId),
              ne(knowledgeBases.id, kbId),
              sql`lower(${knowledgeBases.name}) = lower(${patch.name})`,
            ),
          )
          .limit(1);
        if (duplicate) {
          throw kbNameConflict();
        }
      }
      const updates: Partial<typeof knowledgeBases.$inferInsert> = {};
      if (patch.name !== undefined) {
        updates.name = patch.name;
      }
      if (patch.description !== undefined) {
        updates.description = patch.description;
      }
      if (patch.embedding_model_id !== undefined) {
        updates.embeddingModelId = patch.embedding_model_id;
      }
      if (patch.settings !== undefined) {
        updates.settingsJson = patch.settings;
      }
      const [updated] = await tx
        .update(knowledgeBases)
        .set(updates)
        .where(and(eq(knowledgeBases.id, kbId), activeKbCondition(userId)))
        .returning({ id: knowledgeBases.id });
      if (!updated) {
        throw kbNotFound();
      }
      if (switchingEmbeddingModel) {
        // F25: vectors belong to the old embedding model; hide them and rebuild.
        await tx
          .update(chunks)
          .set({ indexStatus: 'stale' })
          .where(and(eq(chunks.userId, userId), eq(chunks.kbId, kbId), isNull(chunks.deletedAt)));
        embeddingModelChanged = true;
      }
      return selectActiveKnowledgeBaseDto(tx, userId, kbId);
    });
    if (embeddingModelChanged) {
      void import('@/lib/ingestion/reindex')
        .then((mod) => mod.scheduleKbEmbeddingRebuild(userId, kbId))
        .catch((error: unknown) => {
          getLogger().warn({
            event: 'kb.embedding_rebuild_schedule_failed',
            msg: 'failed to schedule KB embedding rebuild',
            kb_id: kbId,
            error: error instanceof Error ? error.message : String(error),
          });
        });
    }
    return result;
  } catch (error) {
    if (isUniqueConstraintViolation(error, ['knowledge_bases_user_name_unique'])) {
      throw kbNameConflict();
    }
    throw error;
  }
}

/**
 * Moves an active knowledge base to the recycle bin and cascades the same
 * deletion timestamp to folders, documents, chunks and import jobs.
 *
 * Existing child deletions keep their earlier timestamp so a later restore only
 * recovers rows that were removed as part of this knowledge base deletion.
 */
export async function softDeleteKnowledgeBase(userId: string, kbId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: knowledgeBases.id })
      .from(knowledgeBases)
      .where(and(eq(knowledgeBases.id, kbId), activeKbCondition(userId)))
      .limit(1)
      .for('update');
    if (!existing) {
      throw kbNotFound();
    }
    const deletedAt = new Date();
    const [deleted] = await tx
      .update(knowledgeBases)
      .set({ status: 'deleted', deletedAt })
      .where(and(eq(knowledgeBases.id, kbId), activeKbCondition(userId)))
      .returning({ id: knowledgeBases.id });
    if (!deleted) {
      throw kbNotFound();
    }
    await tx
      .update(collections)
      .set({ deletedAt })
      .where(
        and(
          activeCollectionCondition(userId),
          eq(collections.kbId, kbId),
          eq(collections.userId, userId),
        ),
      );
    await tx
      .update(documents)
      .set({ deletedAt })
      .where(
        and(eq(documents.userId, userId), eq(documents.kbId, kbId), isNull(documents.deletedAt)),
      );
    await tx
      .update(chunks)
      .set({ deletedAt })
      .where(and(eq(chunks.userId, userId), eq(chunks.kbId, kbId), isNull(chunks.deletedAt)));
    await tx
      .update(importJobs)
      .set({ deletedAt })
      .where(
        and(eq(importJobs.userId, userId), eq(importJobs.kbId, kbId), isNull(importJobs.deletedAt)),
      );
    // 防悬空引用：会话不再保留已删知识库的 id。否则会话仍按"已绑定知识库"渲染，
    // 但检索侧查不到该库，只会静默降级成 direct 回答，用户无法解释为何没有引用。
    await tx
      .update(chatSessions)
      .set({ kbIds: sql`array_remove(${chatSessions.kbIds}, ${kbId}::uuid)` })
      .where(and(eq(chatSessions.userId, userId), sql`${kbId}::uuid = ANY(${chatSessions.kbIds})`));
  });
}

/**
 * Restores a soft-deleted knowledge base and the cascade rows sharing its exact
 * deletion timestamp after checking active quota and name uniqueness.
 *
 * Restored chunks flagged indexed without an embedding are marked stale so they
 * cannot enter retrieval until rebuilt.
 */
export async function restoreKnowledgeBase(
  userId: string,
  kbId: string,
): Promise<KnowledgeBaseDto> {
  const maxKbs = getServerConfig().quota.maxKbs;
  try {
    return await getDb().transaction(async (tx) => {
      await lockUser(tx, userId);
      const [existing] = await tx
        .select({
          id: knowledgeBases.id,
          name: knowledgeBases.name,
          status: knowledgeBases.status,
          deletedAt: knowledgeBases.deletedAt,
        })
        .from(knowledgeBases)
        .where(and(eq(knowledgeBases.id, kbId), eq(knowledgeBases.userId, userId)))
        .limit(1)
        .for('update');
      if (!existing) {
        throw kbNotFound();
      }
      if (existing.status !== 'deleted' || !existing.deletedAt) {
        throw new AppError({
          code: 'CONFLICT',
          message: '只有回收站中的知识库可以恢复',
          status: 409,
        });
      }
      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(knowledgeBases)
        .where(activeKbCondition(userId));
      const used = Number(countRow?.count ?? 0);
      if (used >= maxKbs) {
        throw kbLimitExceeded(maxKbs, used);
      }
      const [duplicate] = await tx
        .select({ id: knowledgeBases.id })
        .from(knowledgeBases)
        .where(
          and(
            activeKbCondition(userId),
            ne(knowledgeBases.id, kbId),
            sql`lower(${knowledgeBases.name}) = lower(${existing.name})`,
          ),
        )
        .limit(1);
      if (duplicate) {
        throw new AppError({
          code: 'CONFLICT',
          message: '已有同名知识库，请先重命名或删除现有同名知识库',
          status: 409,
        });
      }
      const deletedAt = existing.deletedAt;
      const [restored] = await tx
        .update(knowledgeBases)
        .set({ status: 'active', deletedAt: null })
        .where(
          and(
            eq(knowledgeBases.id, kbId),
            eq(knowledgeBases.userId, userId),
            eq(knowledgeBases.status, 'deleted'),
          ),
        )
        .returning({ id: knowledgeBases.id });
      if (!restored) {
        throw kbNotFound();
      }
      await tx
        .update(chunks)
        .set({ indexStatus: 'stale' })
        .where(
          and(
            eq(chunks.userId, userId),
            eq(chunks.kbId, kbId),
            eq(chunks.deletedAt, deletedAt),
            eq(chunks.indexStatus, 'indexed'),
            isNull(chunks.embedding),
          ),
        );
      await tx
        .update(collections)
        .set({ deletedAt: null })
        .where(
          and(
            eq(collections.userId, userId),
            eq(collections.kbId, kbId),
            eq(collections.deletedAt, deletedAt),
          ),
        );
      await tx
        .update(documents)
        .set({ deletedAt: null })
        .where(
          and(
            eq(documents.userId, userId),
            eq(documents.kbId, kbId),
            eq(documents.deletedAt, deletedAt),
          ),
        );
      await tx
        .update(importJobs)
        .set({ deletedAt: null })
        .where(
          and(
            eq(importJobs.userId, userId),
            eq(importJobs.kbId, kbId),
            eq(importJobs.deletedAt, deletedAt),
          ),
        );
      await tx
        .update(chunks)
        .set({ deletedAt: null })
        .where(
          and(eq(chunks.userId, userId), eq(chunks.kbId, kbId), eq(chunks.deletedAt, deletedAt)),
        );
      return selectActiveKnowledgeBaseDto(tx, userId, kbId);
    });
  } catch (error) {
    if (isUniqueConstraintViolation(error, ['knowledge_bases_user_name_unique'])) {
      throw new AppError({
        code: 'CONFLICT',
        message: '已有同名知识库，请先重命名或删除现有同名知识库',
        status: 409,
      });
    }
    throw error;
  }
}

/** Lists active folders of one active knowledge base owned by the user. */
export async function listCollections(userId: string, kbId: string): Promise<CollectionDto[]> {
  return getDb().transaction(async (tx) => {
    const [kb] = await tx
      .select({ id: knowledgeBases.id })
      .from(knowledgeBases)
      .where(and(eq(knowledgeBases.id, kbId), activeKbCondition(userId)))
      .limit(1)
      .for('share');
    if (!kb) {
      throw kbNotFound();
    }
    const rows = await tx
      .select()
      .from(collections)
      .where(and(activeCollectionCondition(userId), eq(collections.kbId, kbId)))
      .orderBy(asc(collections.createdAt), asc(collections.id));
    return rows.map(toCollectionDto);
  });
}

/** Creates a folder under an active knowledge base, validating parent and sibling name. */
export async function createCollection(
  userId: string,
  kbId: string,
  input: CreateCollectionInput,
): Promise<CollectionDto> {
  try {
    return await getDb().transaction(async (tx) => {
      await lockActiveKnowledgeBase(tx, userId, kbId);
      if (input.parent_id) {
        const [parent] = await tx
          .select({ id: collections.id })
          .from(collections)
          .where(
            and(
              activeCollectionCondition(userId),
              eq(collections.id, input.parent_id),
              eq(collections.kbId, kbId),
            ),
          )
          .limit(1);
        if (!parent) {
          throw collectionNotFound();
        }
      }
      const parentCondition =
        input.parent_id === null
          ? isNull(collections.parentId)
          : eq(collections.parentId, input.parent_id);
      const [duplicate] = await tx
        .select({ id: collections.id })
        .from(collections)
        .where(
          and(
            activeCollectionCondition(userId),
            eq(collections.kbId, kbId),
            parentCondition,
            sql`lower(${collections.name}) = lower(${input.name})`,
          ),
        )
        .limit(1);
      if (duplicate) {
        throw collectionNameConflict();
      }
      const [inserted] = await tx
        .insert(collections)
        .values({
          userId,
          kbId,
          parentId: input.parent_id,
          name: input.name,
        })
        .returning();
      if (!inserted) {
        throw new Error('Failed to create collection');
      }
      return toCollectionDto(inserted);
    });
  } catch (error) {
    if (
      isUniqueConstraintViolation(error, [
        'collections_kb_parent_name_unique',
        'collections_kb_root_name_unique',
      ])
    ) {
      throw collectionNameConflict();
    }
    throw error;
  }
}

function invalidCollectionMove(message: string): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message,
    status: 400,
  });
}

/**
 * Renames or moves an active folder inside its knowledge base.
 *
 * Moving under the folder itself or one of its descendants is rejected before
 * the update; destination sibling name conflicts return 409.
 */
export async function updateCollection(
  userId: string,
  collectionId: string,
  patch: UpdateCollectionPatch,
): Promise<CollectionDto> {
  try {
    return await getDb().transaction(async (tx) => {
      const [initial] = await tx
        .select({ kbId: collections.kbId })
        .from(collections)
        .where(and(eq(collections.id, collectionId), activeCollectionCondition(userId)))
        .limit(1);
      if (!initial) {
        throw collectionNotFound();
      }
      await lockActiveKnowledgeBase(tx, userId, initial.kbId);
      const [current] = await tx
        .select()
        .from(collections)
        .where(
          and(
            eq(collections.id, collectionId),
            activeCollectionCondition(userId),
            eq(collections.kbId, initial.kbId),
          ),
        )
        .limit(1)
        .for('update');
      if (!current) {
        throw collectionNotFound();
      }
      if (patch.parent_id !== undefined && patch.parent_id !== null) {
        if (patch.parent_id === collectionId) {
          throw invalidCollectionMove('不能将文件夹移动到自身或其子目录');
        }
        const allNodes = await tx
          .select({ id: collections.id, parentId: collections.parentId })
          .from(collections)
          .where(and(activeCollectionCondition(userId), eq(collections.kbId, initial.kbId)));
        const nodeMap = new Map(allNodes.map((node) => [node.id, node.parentId ?? null]));
        if (!nodeMap.has(patch.parent_id)) {
          throw collectionNotFound();
        }
        let cursor: string | null = patch.parent_id;
        const visited = new Set<string>();
        while (cursor) {
          if (cursor === collectionId) {
            throw invalidCollectionMove('不能将文件夹移动到自身或其子目录');
          }
          if (visited.has(cursor)) {
            throw invalidCollectionMove('文件夹层级存在循环，无法移动');
          }
          visited.add(cursor);
          cursor = nodeMap.get(cursor) ?? null;
        }
      }
      const effectiveParentId =
        patch.parent_id !== undefined ? patch.parent_id : (current.parentId ?? null);
      const effectiveName = patch.name ?? current.name;
      const parentCondition =
        effectiveParentId === null
          ? isNull(collections.parentId)
          : eq(collections.parentId, effectiveParentId);
      const [duplicate] = await tx
        .select({ id: collections.id })
        .from(collections)
        .where(
          and(
            activeCollectionCondition(userId),
            eq(collections.kbId, initial.kbId),
            ne(collections.id, collectionId),
            parentCondition,
            sql`lower(${collections.name}) = lower(${effectiveName})`,
          ),
        )
        .limit(1);
      if (duplicate) {
        throw collectionNameConflict();
      }
      const updates: Partial<typeof collections.$inferInsert> = {};
      if (patch.name !== undefined) {
        updates.name = patch.name;
      }
      if (patch.parent_id !== undefined) {
        updates.parentId = patch.parent_id;
      }
      const [updated] = await tx
        .update(collections)
        .set(updates)
        .where(
          and(
            eq(collections.id, collectionId),
            activeCollectionCondition(userId),
            eq(collections.kbId, initial.kbId),
          ),
        )
        .returning();
      if (!updated) {
        throw collectionNotFound();
      }
      return toCollectionDto(updated);
    });
  } catch (error) {
    if (
      isUniqueConstraintViolation(error, [
        'collections_kb_parent_name_unique',
        'collections_kb_root_name_unique',
      ])
    ) {
      throw collectionNameConflict();
    }
    throw error;
  }
}

/**
 * Soft-deletes a folder subtree and moves active documents in that subtree to
 * the deleted folder's parent (or root) so document content is never hidden or
 * deleted by a folder removal.
 */
export async function deleteCollection(userId: string, collectionId: string): Promise<void> {
  await getDb().transaction(async (tx) => {
    const [initial] = await tx
      .select({ kbId: collections.kbId })
      .from(collections)
      .where(and(eq(collections.id, collectionId), activeCollectionCondition(userId)))
      .limit(1);
    if (!initial) {
      throw collectionNotFound();
    }
    await lockActiveKnowledgeBase(tx, userId, initial.kbId);
    const [current] = await tx
      .select()
      .from(collections)
      .where(
        and(
          eq(collections.id, collectionId),
          activeCollectionCondition(userId),
          eq(collections.kbId, initial.kbId),
        ),
      )
      .limit(1)
      .for('update');
    if (!current) {
      throw collectionNotFound();
    }
    const nodes = await tx
      .select({ id: collections.id, parentId: collections.parentId })
      .from(collections)
      .where(and(activeCollectionCondition(userId), eq(collections.kbId, initial.kbId)));
    const children = new Map<string, string[]>();
    for (const node of nodes) {
      if (!node.parentId) {
        continue;
      }
      const list = children.get(node.parentId) ?? [];
      list.push(node.id);
      children.set(node.parentId, list);
    }
    const subtree: string[] = [];
    const stack = [current.id];
    const visited = new Set<string>();
    while (stack.length > 0) {
      const id = stack.pop();
      if (!id || visited.has(id)) {
        continue;
      }
      visited.add(id);
      subtree.push(id);
      for (const child of children.get(id) ?? []) {
        stack.push(child);
      }
    }
    await tx
      .update(documents)
      .set({ collectionId: current.parentId ?? null })
      .where(
        and(
          eq(documents.userId, userId),
          eq(documents.kbId, current.kbId),
          isNull(documents.deletedAt),
          inArray(documents.collectionId, subtree),
        ),
      );
    const deletedAt = new Date();
    await tx
      .update(collections)
      .set({ deletedAt })
      .where(
        and(
          activeCollectionCondition(userId),
          eq(collections.kbId, current.kbId),
          inArray(collections.id, subtree),
        ),
      );
  });
}
