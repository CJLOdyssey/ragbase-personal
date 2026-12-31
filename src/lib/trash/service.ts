import 'server-only';
import { and, desc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { getDb, type Database } from '@/lib/db/client';
import {
  chatSessions,
  chunks,
  cleanupJobs,
  collections,
  documents,
  importJobs,
  knowledgeBases,
  memories,
  users,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { toDocumentDto } from '@/lib/ingestion/documents';
import { removeImportJob } from '@/lib/ingestion/queue';
import { listDeletedKnowledgeBases, restoreKnowledgeBase } from '@/lib/knowledge/service';
import { getLogger } from '@/lib/logger';
import { enqueueCleanupJobsBestEffort } from './cleanup_queue';
import type {
  ChatSessionTrashDto,
  MemoryTrashDto,
  TrashEmptyResponse,
  TrashOverview,
  TrashPurgeResponse,
  TrashRestoreResponse,
  TrashSelection,
} from './validation';

type TrashTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];
type DocumentRow = typeof documents.$inferSelect;
type ChatSessionRow = typeof chatSessions.$inferSelect;
type MemoryRow = typeof memories.$inferSelect;

export const TRASH_LIST_LIMIT_PER_TYPE = 100;
export const TRASH_RETENTION_DAYS = 30;
const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export interface TrashExpirationResult {
  cutoff: string;
  expired: {
    knowledge_bases: number;
    documents: number;
    chat_sessions: number;
    memories: number;
    total: number;
  };
  cleanup_job_ids: string[];
}

function trashItemNotFound(): AppError {
  return new AppError({
    code: 'TRASH_ITEM_NOT_FOUND',
    message: '回收站条目不存在或不属于当前用户',
    status: 404,
  });
}

function trashConflict(message: string): AppError {
  return new AppError({
    code: 'CONFLICT',
    message,
    status: 409,
  });
}

async function lockUser(tx: TrashTransaction, userId: string): Promise<void> {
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

function toIso(value: Date): string {
  return value.toISOString();
}

function toChatSessionTrashDto(row: ChatSessionRow): ChatSessionTrashDto {
  return {
    id: row.id,
    title: row.title,
    kb_ids: row.kbIds,
    created_at: toIso(row.createdAt),
    updated_at: toIso(row.updatedAt),
    deleted_at: row.deletedAt ? toIso(row.deletedAt) : null,
  };
}

function toMemoryTrashDto(row: MemoryRow): MemoryTrashDto {
  return {
    id: row.id,
    content: row.content,
    enabled: row.enabled,
    created_at: toIso(row.createdAt),
    updated_at: toIso(row.updatedAt),
    deleted_at: row.deletedAt ? toIso(row.deletedAt) : null,
  };
}

function topLevelDocumentCondition(userId: string) {
  return and(
    eq(documents.userId, userId),
    isNotNull(documents.deletedAt),
    eq(knowledgeBases.userId, userId),
    eq(knowledgeBases.status, 'active'),
    isNull(knowledgeBases.deletedAt),
  );
}

async function removeImportJobsBestEffort(importJobIds: readonly string[]): Promise<void> {
  let failed = 0;
  for (const jobId of importJobIds) {
    try {
      await removeImportJob(jobId);
    } catch {
      failed += 1;
    }
  }
  if (failed > 0) {
    getLogger().warn({
      event: 'trash.import_job_remove_failed',
      msg: 'failed to remove queued import job references for purged documents',
      failed_count: failed,
    });
  }
}

/**
 * Lists the current user's top-level recycle bin entries and counts.
 *
 * Documents inside deleted or deleting knowledge bases are not listed
 * independently; restoring the knowledge base makes its separately deleted
 * documents visible as top-level entries again.
 */
export async function getTrashOverview(userId: string): Promise<TrashOverview> {
  const db = getDb();
  const kbWhere = and(
    eq(knowledgeBases.userId, userId),
    eq(knowledgeBases.status, 'deleted'),
    isNotNull(knowledgeBases.deletedAt),
  );
  const docWhere = topLevelDocumentCondition(userId);
  const sessionWhere = and(eq(chatSessions.userId, userId), isNotNull(chatSessions.deletedAt));
  const memoryWhere = and(eq(memories.userId, userId), isNotNull(memories.deletedAt));

  const [
    deletedKbs,
    docRows,
    sessionRows,
    memoryRows,
    kbCountRows,
    docCountRows,
    sessionCountRows,
    memoryCountRows,
  ] = await Promise.all([
    listDeletedKnowledgeBases(userId, TRASH_LIST_LIMIT_PER_TYPE),
    db
      .select({ document: documents })
      .from(documents)
      .innerJoin(knowledgeBases, eq(knowledgeBases.id, documents.kbId))
      .where(docWhere)
      .orderBy(desc(documents.deletedAt), desc(documents.id))
      .limit(TRASH_LIST_LIMIT_PER_TYPE),
    db
      .select()
      .from(chatSessions)
      .where(sessionWhere)
      .orderBy(desc(chatSessions.deletedAt), desc(chatSessions.id))
      .limit(TRASH_LIST_LIMIT_PER_TYPE),
    db
      .select()
      .from(memories)
      .where(memoryWhere)
      .orderBy(desc(memories.deletedAt), desc(memories.id))
      .limit(TRASH_LIST_LIMIT_PER_TYPE),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(knowledgeBases)
      .where(kbWhere),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(documents)
      .innerJoin(knowledgeBases, eq(knowledgeBases.id, documents.kbId))
      .where(docWhere),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(chatSessions)
      .where(sessionWhere),
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(memories)
      .where(memoryWhere),
  ]);

  const counts = {
    knowledge_bases: Number(kbCountRows[0]?.count ?? 0),
    documents: Number(docCountRows[0]?.count ?? 0),
    sessions: Number(sessionCountRows[0]?.count ?? 0),
    memories: Number(memoryCountRows[0]?.count ?? 0),
  };
  return {
    counts: {
      ...counts,
      total: counts.knowledge_bases + counts.documents + counts.sessions + counts.memories,
    },
    knowledge_bases: deletedKbs,
    documents: docRows.map((row) => toDocumentDto(row.document)),
    sessions: sessionRows.map(toChatSessionTrashDto),
    memories: memoryRows.map(toMemoryTrashDto),
  };
}

async function restoreDocumentInTransaction(
  tx: TrashTransaction,
  userId: string,
  documentId: string,
): Promise<DocumentRow> {
  await lockUser(tx, userId);
  const [document] = await tx
    .select()
    .from(documents)
    .where(
      and(
        eq(documents.id, documentId),
        eq(documents.userId, userId),
        isNotNull(documents.deletedAt),
      ),
    )
    .limit(1)
    .for('update');
  if (!document || !document.deletedAt) {
    throw trashItemNotFound();
  }
  const [kb] = await tx
    .select({
      status: knowledgeBases.status,
      deletedAt: knowledgeBases.deletedAt,
    })
    .from(knowledgeBases)
    .where(and(eq(knowledgeBases.id, document.kbId), eq(knowledgeBases.userId, userId)))
    .limit(1);
  if (!kb || kb.status !== 'active' || kb.deletedAt !== null) {
    throw trashConflict('所属知识库仍在回收站或正在删除，请先恢复知识库');
  }

  let collectionId = document.collectionId;
  if (collectionId !== null) {
    const [collection] = await tx
      .select({ id: collections.id })
      .from(collections)
      .where(
        and(
          eq(collections.id, collectionId),
          eq(collections.userId, userId),
          eq(collections.kbId, document.kbId),
          isNull(collections.deletedAt),
        ),
      )
      .limit(1);
    if (!collection) {
      collectionId = null;
    }
  }

  const cascadeDeletedAt = document.deletedAt;
  await tx
    .update(documents)
    .set({ deletedAt: null, collectionId })
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)));
  await tx
    .update(chunks)
    .set({ deletedAt: null })
    .where(
      and(
        eq(chunks.userId, userId),
        eq(chunks.documentId, documentId),
        eq(chunks.deletedAt, cascadeDeletedAt),
      ),
    );
  await tx
    .update(chunks)
    .set({ indexStatus: 'stale' })
    .where(
      and(
        eq(chunks.userId, userId),
        eq(chunks.documentId, documentId),
        isNull(chunks.deletedAt),
        eq(chunks.indexStatus, 'indexed'),
        and(isNull(chunks.embedding), isNull(chunks.embeddingFlex)),
      ),
    );
  await tx
    .update(importJobs)
    .set({ deletedAt: null })
    .where(
      and(
        eq(importJobs.userId, userId),
        eq(importJobs.documentId, documentId),
        eq(importJobs.deletedAt, cascadeDeletedAt),
      ),
    );
  const [restored] = await tx
    .select()
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    .limit(1);
  if (!restored) {
    throw trashItemNotFound();
  }
  return restored;
}

/** Restores one top-level recycle bin item owned by the current user. */
export async function restoreTrashItem(
  userId: string,
  selection: TrashSelection,
): Promise<TrashRestoreResponse> {
  const db = getDb();
  if (selection.resource_type === 'knowledge_base') {
    const [kb] = await db
      .select({
        status: knowledgeBases.status,
        deletedAt: knowledgeBases.deletedAt,
      })
      .from(knowledgeBases)
      .where(and(eq(knowledgeBases.id, selection.id), eq(knowledgeBases.userId, userId)))
      .limit(1);
    if (!kb) {
      throw trashItemNotFound();
    }
    if (kb.status !== 'deleted' || !kb.deletedAt) {
      throw trashConflict('只有回收站中的知识库可以恢复');
    }
    await restoreKnowledgeBase(userId, selection.id);
    return {
      resource_type: selection.resource_type,
      id: selection.id,
      restored: true,
      deleted_at: null,
    };
  }

  if (selection.resource_type === 'document') {
    await db.transaction((tx) => restoreDocumentInTransaction(tx, userId, selection.id));
    return {
      resource_type: selection.resource_type,
      id: selection.id,
      restored: true,
      deleted_at: null,
    };
  }

  if (selection.resource_type === 'chat_session') {
    const [restored] = await db
      .update(chatSessions)
      .set({ status: 'active', deletedAt: null })
      .where(
        and(
          eq(chatSessions.id, selection.id),
          eq(chatSessions.userId, userId),
          isNotNull(chatSessions.deletedAt),
        ),
      )
      .returning({ id: chatSessions.id });
    if (!restored) {
      throw trashItemNotFound();
    }
    return {
      resource_type: selection.resource_type,
      id: selection.id,
      restored: true,
      deleted_at: null,
    };
  }

  const [restored] = await db
    .update(memories)
    .set({ deletedAt: null })
    .where(
      and(
        eq(memories.id, selection.id),
        eq(memories.userId, userId),
        isNotNull(memories.deletedAt),
      ),
    )
    .returning({ id: memories.id });
  if (!restored) {
    throw trashItemNotFound();
  }
  return {
    resource_type: selection.resource_type,
    id: selection.id,
    restored: true,
    deleted_at: null,
  };
}

/**
 * Accepts permanent purge of one top-level item. Knowledge bases transition to
 * `deleting`; documents are physically removed with their chunks/import jobs
 * in the same transaction. OSS deletion always runs asynchronously through a
 * persisted cleanup_jobs row.
 */
export async function purgeTrashItem(
  userId: string,
  selection: TrashSelection,
  requestId: string,
): Promise<TrashPurgeResponse> {
  if (selection.resource_type === 'chat_session') {
    const deleted = await getDb().transaction(async (tx) => {
      await lockUser(tx, userId);
      return tx
        .delete(chatSessions)
        .where(
          and(
            eq(chatSessions.id, selection.id),
            eq(chatSessions.userId, userId),
            isNotNull(chatSessions.deletedAt),
          ),
        )
        .returning({ id: chatSessions.id });
    });
    if (deleted.length === 0) {
      throw trashItemNotFound();
    }
    return { resource_type: 'chat_session', id: selection.id, accepted: true };
  }
  if (selection.resource_type === 'memory') {
    const deleted = await getDb().transaction(async (tx) => {
      await lockUser(tx, userId);
      return tx
        .delete(memories)
        .where(
          and(
            eq(memories.id, selection.id),
            eq(memories.userId, userId),
            isNotNull(memories.deletedAt),
          ),
        )
        .returning({ id: memories.id });
    });
    if (deleted.length === 0) {
      throw trashItemNotFound();
    }
    return { resource_type: 'memory', id: selection.id, accepted: true };
  }
  if (selection.resource_type === 'knowledge_base') {
    const jobId = await getDb().transaction(async (tx) => {
      await lockUser(tx, userId);
      const [kb] = await tx
        .select({ id: knowledgeBases.id })
        .from(knowledgeBases)
        .where(
          and(
            eq(knowledgeBases.id, selection.id),
            eq(knowledgeBases.userId, userId),
            eq(knowledgeBases.status, 'deleted'),
            isNotNull(knowledgeBases.deletedAt),
          ),
        )
        .limit(1)
        .for('update');
      if (!kb) {
        throw trashItemNotFound();
      }
      await tx
        .update(knowledgeBases)
        .set({ status: 'deleting' })
        .where(and(eq(knowledgeBases.id, kb.id), eq(knowledgeBases.userId, userId)));
      const [job] = await tx
        .insert(cleanupJobs)
        .values({
          userId,
          resourceType: 'knowledge_base',
          resourceId: kb.id,
          status: 'queued',
          payloadJson: {},
        })
        .returning({ id: cleanupJobs.id });
      if (!job) {
        throw new AppError({
          code: 'CLEANUP_FAILED',
          message: '清理任务创建失败',
          status: 500,
        });
      }
      return job.id;
    });
    await enqueueCleanupJobsBestEffort([jobId], requestId);
    return { resource_type: 'knowledge_base', id: selection.id, accepted: true };
  }

  const result = await getDb().transaction(async (tx) => {
    await lockUser(tx, userId);
    const [document] = await tx
      .select({
        id: documents.id,
        kbId: documents.kbId,
        ossKey: documents.ossKey,
        deletedAt: documents.deletedAt,
      })
      .from(documents)
      .where(
        and(
          eq(documents.id, selection.id),
          eq(documents.userId, userId),
          isNotNull(documents.deletedAt),
        ),
      )
      .limit(1)
      .for('update');
    if (!document) {
      throw trashItemNotFound();
    }
    const [kb] = await tx
      .select({ id: knowledgeBases.id })
      .from(knowledgeBases)
      .where(
        and(
          eq(knowledgeBases.id, document.kbId),
          eq(knowledgeBases.userId, userId),
          eq(knowledgeBases.status, 'active'),
          isNull(knowledgeBases.deletedAt),
        ),
      )
      .limit(1);
    if (!kb) {
      throw trashItemNotFound();
    }
    const relatedImportJobs = await tx
      .select({ id: importJobs.id })
      .from(importJobs)
      .where(and(eq(importJobs.userId, userId), eq(importJobs.documentId, document.id)));
    const [job] = await tx
      .insert(cleanupJobs)
      .values({
        userId,
        resourceType: 'document',
        resourceId: document.id,
        status: 'queued',
        payloadJson: { oss_key: document.ossKey },
      })
      .returning({ id: cleanupJobs.id });
    if (!job) {
      throw new AppError({
        code: 'CLEANUP_FAILED',
        message: '清理任务创建失败',
        status: 500,
      });
    }
    await tx
      .delete(importJobs)
      .where(and(eq(importJobs.userId, userId), eq(importJobs.documentId, document.id)));
    await tx
      .delete(documents)
      .where(and(eq(documents.id, document.id), eq(documents.userId, userId)));
    return { jobId: job.id, importJobIds: relatedImportJobs.map((row) => row.id) };
  });
  await enqueueCleanupJobsBestEffort([result.jobId], requestId);
  await removeImportJobsBestEffort(result.importJobIds);
  return { resource_type: 'document', id: selection.id, accepted: true };
}

interface PurgeCandidates {
  kbIds: string[];
  documents: Array<{ id: string; ossKey: string | null }>;
  sessionIds: string[];
  memoryIds: string[];
}

async function collectPurgeCandidates(
  tx: TrashTransaction,
  userId: string,
  cutoff: Date | null,
): Promise<PurgeCandidates> {
  const kbConditions = [
    eq(knowledgeBases.userId, userId),
    eq(knowledgeBases.status, 'deleted'),
    isNotNull(knowledgeBases.deletedAt),
  ];
  if (cutoff) {
    kbConditions.push(lte(knowledgeBases.deletedAt, cutoff));
  }
  const kbRows = await tx
    .select({ id: knowledgeBases.id })
    .from(knowledgeBases)
    .where(and(...kbConditions))
    .for('update');

  const docConditions = [topLevelDocumentCondition(userId)];
  if (cutoff) {
    docConditions.push(lte(documents.deletedAt, cutoff));
  }
  const docRows = await tx
    .select({ id: documents.id, ossKey: documents.ossKey })
    .from(documents)
    .innerJoin(knowledgeBases, eq(knowledgeBases.id, documents.kbId))
    .where(and(...docConditions))
    .for('update', { of: documents });

  const sessionConditions = [eq(chatSessions.userId, userId), isNotNull(chatSessions.deletedAt)];
  if (cutoff) {
    sessionConditions.push(lte(chatSessions.deletedAt, cutoff));
  }
  const sessionRows = await tx
    .select({ id: chatSessions.id })
    .from(chatSessions)
    .where(and(...sessionConditions))
    .for('update');

  const memoryConditions = [eq(memories.userId, userId), isNotNull(memories.deletedAt)];
  if (cutoff) {
    memoryConditions.push(lte(memories.deletedAt, cutoff));
  }
  const memoryRows = await tx
    .select({ id: memories.id })
    .from(memories)
    .where(and(...memoryConditions))
    .for('update');

  return {
    kbIds: kbRows.map((row) => row.id),
    documents: docRows,
    sessionIds: sessionRows.map((row) => row.id),
    memoryIds: memoryRows.map((row) => row.id),
  };
}

interface PurgeOutcome {
  accepted: number;
  cleanupJobIds: string[];
  importJobIds: string[];
}

async function purgeCandidatesInTransaction(
  tx: TrashTransaction,
  userId: string,
  candidates: PurgeCandidates,
): Promise<PurgeOutcome> {
  const cleanupJobIds: string[] = [];
  const importJobIds: string[] = [];

  for (const kbId of candidates.kbIds) {
    const updated = await tx
      .update(knowledgeBases)
      .set({ status: 'deleting' })
      .where(
        and(
          eq(knowledgeBases.id, kbId),
          eq(knowledgeBases.userId, userId),
          eq(knowledgeBases.status, 'deleted'),
        ),
      )
      .returning({ id: knowledgeBases.id });
    if (updated.length === 0) {
      continue;
    }
    const [job] = await tx
      .insert(cleanupJobs)
      .values({
        userId,
        resourceType: 'knowledge_base',
        resourceId: kbId,
        status: 'queued',
        payloadJson: {},
      })
      .returning({ id: cleanupJobs.id });
    if (!job) {
      throw new AppError({
        code: 'CLEANUP_FAILED',
        message: '清理任务创建失败',
        status: 500,
      });
    }
    cleanupJobIds.push(job.id);
  }

  if (candidates.documents.length > 0) {
    const documentIds = candidates.documents.map((row) => row.id);
    const relatedJobs = await tx
      .select({ id: importJobs.id })
      .from(importJobs)
      .where(and(eq(importJobs.userId, userId), inArray(importJobs.documentId, documentIds)));
    importJobIds.push(...relatedJobs.map((row) => row.id));
    for (const document of candidates.documents) {
      const [job] = await tx
        .insert(cleanupJobs)
        .values({
          userId,
          resourceType: 'document',
          resourceId: document.id,
          status: 'queued',
          payloadJson: { oss_key: document.ossKey },
        })
        .returning({ id: cleanupJobs.id });
      if (!job) {
        throw new AppError({
          code: 'CLEANUP_FAILED',
          message: '清理任务创建失败',
          status: 500,
        });
      }
      cleanupJobIds.push(job.id);
    }
    await tx
      .delete(importJobs)
      .where(and(eq(importJobs.userId, userId), inArray(importJobs.documentId, documentIds)));
    await tx
      .delete(documents)
      .where(and(eq(documents.userId, userId), inArray(documents.id, documentIds)));
  }

  if (candidates.sessionIds.length > 0) {
    await tx
      .delete(chatSessions)
      .where(and(eq(chatSessions.userId, userId), inArray(chatSessions.id, candidates.sessionIds)));
  }
  if (candidates.memoryIds.length > 0) {
    await tx
      .delete(memories)
      .where(and(eq(memories.userId, userId), inArray(memories.id, candidates.memoryIds)));
  }

  return {
    accepted:
      candidates.kbIds.length +
      candidates.documents.length +
      candidates.sessionIds.length +
      candidates.memoryIds.length,
    cleanupJobIds,
    importJobIds,
  };
}

/** Empties every top-level recycle bin entry owned by the current user. */
export async function emptyTrash(userId: string, requestId: string): Promise<TrashEmptyResponse> {
  const outcome = await getDb().transaction(async (tx) => {
    await lockUser(tx, userId);
    const candidates = await collectPurgeCandidates(tx, userId, null);
    return purgeCandidatesInTransaction(tx, userId, candidates);
  });
  await enqueueCleanupJobsBestEffort(outcome.cleanupJobIds, requestId);
  await removeImportJobsBestEffort(outcome.importJobIds);
  return { accepted: outcome.accepted };
}

/**
 * Permanently purges top-level recycle bin entries older than 30 days.
 *
 * The sweep is idempotent: transitioning knowledge bases to `deleting`,
 * deleting other rows, and removing expired items from future candidate sets
 * means repeated runs do not create duplicate cleanup jobs or counts.
 */
export async function expireTrashItems(
  options: { now?: Date; limit?: number; requestId?: string } = {},
): Promise<TrashExpirationResult> {
  const now = options.now ?? new Date();
  const cutoff = new Date(now.getTime() - TRASH_RETENTION_MS);
  const limit = Math.max(1, Math.min(500, options.limit ?? 100));
  const db = getDb();

  const [kbUserRows, docUserRows, sessionUserRows, memoryUserRows] = await Promise.all([
    db
      .selectDistinct({ userId: knowledgeBases.userId })
      .from(knowledgeBases)
      .where(
        and(
          eq(knowledgeBases.status, 'deleted'),
          isNotNull(knowledgeBases.deletedAt),
          lte(knowledgeBases.deletedAt, cutoff),
        ),
      ),
    db
      .selectDistinct({ userId: documents.userId })
      .from(documents)
      .innerJoin(knowledgeBases, eq(knowledgeBases.id, documents.kbId))
      .where(
        and(
          isNotNull(documents.deletedAt),
          eq(knowledgeBases.userId, documents.userId),
          eq(knowledgeBases.status, 'active'),
          isNull(knowledgeBases.deletedAt),
          lte(documents.deletedAt, cutoff),
        ),
      ),
    db
      .selectDistinct({ userId: chatSessions.userId })
      .from(chatSessions)
      .where(and(isNotNull(chatSessions.deletedAt), lte(chatSessions.deletedAt, cutoff))),
    db
      .selectDistinct({ userId: memories.userId })
      .from(memories)
      .where(and(isNotNull(memories.deletedAt), lte(memories.deletedAt, cutoff))),
  ]);

  const userIds = Array.from(
    new Set([
      ...kbUserRows.map((row) => row.userId),
      ...docUserRows.map((row) => row.userId),
      ...sessionUserRows.map((row) => row.userId),
      ...memoryUserRows.map((row) => row.userId),
    ]),
  )
    .sort()
    .slice(0, limit);

  const expired = {
    knowledge_bases: 0,
    documents: 0,
    chat_sessions: 0,
    memories: 0,
    total: 0,
  };
  const cleanupJobIds: string[] = [];

  for (const userId of userIds) {
    const transactionResult = await db.transaction(async (tx) => {
      await lockUser(tx, userId);
      const candidates = await collectPurgeCandidates(tx, userId, cutoff);
      const outcome = await purgeCandidatesInTransaction(tx, userId, candidates);
      return { candidates, outcome };
    });
    expired.knowledge_bases += transactionResult.candidates.kbIds.length;
    expired.documents += transactionResult.candidates.documents.length;
    expired.chat_sessions += transactionResult.candidates.sessionIds.length;
    expired.memories += transactionResult.candidates.memoryIds.length;
    cleanupJobIds.push(...transactionResult.outcome.cleanupJobIds);
    await enqueueCleanupJobsBestEffort(transactionResult.outcome.cleanupJobIds, options.requestId);
    await removeImportJobsBestEffort(transactionResult.outcome.importJobIds);
  }
  expired.total =
    expired.knowledge_bases + expired.documents + expired.chat_sessions + expired.memories;
  if (expired.total > 0) {
    getLogger().info({
      event: 'trash.expiration_sweep',
      msg: 'expired recycle bin items accepted for permanent purge',
      expired_count: expired.total,
      knowledge_base_count: expired.knowledge_bases,
      document_count: expired.documents,
      chat_session_count: expired.chat_sessions,
      memory_count: expired.memories,
      request_id: options.requestId,
    });
  }
  return {
    cutoff: cutoff.toISOString(),
    expired,
    cleanup_job_ids: cleanupJobIds,
  };
}

/** Exposes the retention cutoff helper for deterministic tests/schedulers. */
export function trashRetentionCutoff(now: Date): Date {
  return new Date(now.getTime() - TRASH_RETENTION_MS);
}
