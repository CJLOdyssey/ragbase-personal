import 'server-only';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import {
  backupJobs,
  chatRuns,
  chatSessions,
  chunks,
  cleanupJobs,
  collections,
  documents,
  importJobs,
  knowledgeBases,
  userSettings,
  users,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import {
  buildUserDocumentObjectKey,
  createPrivateObjectStorage,
  type PrivateObjectStorage,
} from '@/lib/ingestion/storage';
import { getLogger } from '@/lib/logger';
import { enqueueCleanupJobsBestEffort } from '@/lib/trash/cleanup_queue';
import { decodeBackupFile, decryptBackupPassword, encryptBackupPayload } from './crypto';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  type BackupChatRunRow,
  type BackupCollectionRow,
  type BackupPayload,
  type BackupUserSettingsRow,
} from './validation';

export interface ApplyBackupImportResult {
  counts: {
    user_settings: number;
    trash_knowledge_bases: number;
    trash_documents: number;
    trash_chat_sessions: number;
  };
  oldCleanupJobs: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function toSettingsPayload(
  row: typeof userSettings.$inferSelect | undefined,
): BackupUserSettingsRow | null {
  if (!row) {
    return null;
  }
  return {
    theme: row.theme as BackupUserSettingsRow['theme'],
    font_size: row.fontSize,
    send_mode: row.sendMode as BackupUserSettingsRow['send_mode'],
    accent: row.accent as BackupUserSettingsRow['accent'],
    reduce_motion: row.reduceMotion,
    language: row.language as BackupUserSettingsRow['language'],
    timezone: row.timezone,
    updated_at: row.updatedAt.toISOString(),
  };
}

/**
 * Builds the settings-level backup payload: personal settings plus, when
 * `includeTrash` is true, the user's deleted knowledge bases, top-level
 * deleted documents and deleted chat sessions with enough content to restore.
 * Active knowledge bases, documents, conversations, memories and model
 * configuration are intentionally out of scope.
 */
export async function buildBackupPayload(input: {
  userId: string;
  includeTrash: boolean;
}): Promise<BackupPayload> {
  const db = getDb();
  const userId = input.userId;
  const [settingsRow] = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);
  const userSettingsPayload = toSettingsPayload(settingsRow);

  if (!input.includeTrash) {
    return {
      format: BACKUP_FORMAT,
      version: BACKUP_VERSION,
      exported_at: new Date().toISOString(),
      include_trash: false,
      data: {
        user_settings: userSettingsPayload,
        trash: null,
      },
    };
  }

  const deletedKbs = await db
    .select()
    .from(knowledgeBases)
    .where(
      and(
        eq(knowledgeBases.userId, userId),
        eq(knowledgeBases.status, 'deleted'),
        isNotNull(knowledgeBases.deletedAt),
      ),
    )
    .orderBy(asc(knowledgeBases.createdAt), asc(knowledgeBases.id));
  const deletedKbIds = deletedKbs.map((row) => row.id);
  const kbDeletedAt = new Map(
    deletedKbs.map((row) => [row.id, (row.deletedAt as Date).toISOString()]),
  );

  const collectionRows =
    deletedKbIds.length > 0
      ? await db
          .select()
          .from(collections)
          .where(and(eq(collections.userId, userId), inArray(collections.kbId, deletedKbIds)))
          .orderBy(asc(collections.createdAt), asc(collections.id))
      : [];

  const kbDocRows =
    deletedKbIds.length > 0
      ? await db
          .select()
          .from(documents)
          .where(
            and(
              eq(documents.userId, userId),
              inArray(documents.kbId, deletedKbIds),
              isNotNull(documents.deletedAt),
            ),
          )
          .orderBy(asc(documents.createdAt), asc(documents.id))
      : [];
  const topDeletedDocRows = await db
    .select({ doc: documents, kbName: knowledgeBases.name })
    .from(documents)
    .innerJoin(knowledgeBases, eq(knowledgeBases.id, documents.kbId))
    .where(
      and(
        eq(documents.userId, userId),
        isNotNull(documents.deletedAt),
        eq(knowledgeBases.userId, userId),
        eq(knowledgeBases.status, 'active'),
        isNull(knowledgeBases.deletedAt),
      ),
    )
    .orderBy(asc(documents.createdAt), asc(documents.id));
  const selectedDocs = [...kbDocRows, ...topDeletedDocRows.map((row) => row.doc)];
  const sourceKbNames = new Map(topDeletedDocRows.map((row) => [row.doc.id, row.kbName]));
  const docIds = selectedDocs.map((row) => row.id);
  const docDeletedAt = new Map(
    selectedDocs.map((row) => [
      row.id,
      (row.deletedAt ?? new Date(kbDeletedAt.get(row.kbId) ?? Date.now())).toISOString(),
    ]),
  );

  const chunkRows =
    docIds.length > 0
      ? await db
          .select()
          .from(chunks)
          .where(and(eq(chunks.userId, userId), inArray(chunks.documentId, docIds)))
          .orderBy(asc(chunks.documentId), asc(chunks.chunkIndex), asc(chunks.id))
      : [];

  const sessionRows = await db
    .select()
    .from(chatSessions)
    .where(
      and(
        eq(chatSessions.userId, userId),
        eq(chatSessions.status, 'deleted'),
        isNotNull(chatSessions.deletedAt),
      ),
    )
    .orderBy(asc(chatSessions.createdAt), asc(chatSessions.id));
  const sessionIds = sessionRows.map((row) => row.id);
  const runRows =
    sessionIds.length > 0
      ? await db
          .select()
          .from(chatRuns)
          .where(and(eq(chatRuns.userId, userId), inArray(chatRuns.sessionId, sessionIds)))
          .orderBy(asc(chatRuns.createdAt), asc(chatRuns.id))
      : [];

  const chunkCountMap = new Map<string, number>();
  for (const row of chunkRows) {
    chunkCountMap.set(row.documentId, (chunkCountMap.get(row.documentId) ?? 0) + 1);
  }

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: new Date().toISOString(),
    include_trash: true,
    data: {
      user_settings: userSettingsPayload,
      trash: {
        knowledge_bases: deletedKbs.map((row) => ({
          id: row.id,
          name: row.name,
          description: row.description,
          kb_type: row.kbType as 'dataset' | 'website' | 'api',
          status: 'deleted',
          settings_json: asRecord(row.settingsJson),
          created_at: row.createdAt.toISOString(),
          updated_at: row.updatedAt.toISOString(),
          deleted_at: kbDeletedAt.get(row.id)!,
        })),
        collections: collectionRows.map((row) => ({
          id: row.id,
          kb_id: row.kbId,
          parent_id: row.parentId,
          name: row.name,
          created_at: row.createdAt.toISOString(),
          updated_at: row.updatedAt.toISOString(),
          deleted_at: (
            row.deletedAt ?? new Date(kbDeletedAt.get(row.kbId) ?? Date.now())
          ).toISOString(),
        })),
        documents: selectedDocs.map((row) => ({
          id: row.id,
          kb_id: row.kbId,
          collection_id: row.collectionId,
          name: row.name,
          doc_type: row.docType as 'document' | 'website' | 'image' | 'virtual',
          format: row.format,
          mime_type: row.mimeType,
          size_bytes: row.sizeBytes,
          source: row.source as 'upload' | 'url' | 'custom_text',
          source_ref: row.sourceRef,
          raw_text: row.rawText,
          parse_config_json: asRecord(row.parseConfigJson),
          status: row.status as 'pending' | 'processing' | 'indexed' | 'failed',
          error_code: row.errorCode,
          error_message: row.errorMessage,
          chunk_count: chunkCountMap.get(row.id) ?? 0,
          tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
          is_disabled: row.isDisabled,
          created_at: row.createdAt.toISOString(),
          updated_at: row.updatedAt.toISOString(),
          deleted_at: docDeletedAt.get(row.id)!,
          ...(sourceKbNames.has(row.id) ? { source_kb_name: sourceKbNames.get(row.id)! } : {}),
        })),
        chunks: chunkRows.map((row) => ({
          id: row.id,
          document_id: row.documentId,
          kb_id: row.kbId,
          chunk_index: row.chunkIndex,
          text: row.text,
          token_count: row.tokenCount,
          tags: Array.isArray(row.tags) ? (row.tags as string[]) : [],
          metadata_json: asRecord(row.metadataJson),
          enabled: row.enabled,
          content_hash: row.contentHash,
          created_at: row.createdAt.toISOString(),
          updated_at: row.updatedAt.toISOString(),
          deleted_at: (
            row.deletedAt ?? new Date(docDeletedAt.get(row.documentId) ?? Date.now())
          ).toISOString(),
        })),
        chat_sessions: sessionRows.map((row) => ({
          id: row.id,
          title: row.title,
          status: 'deleted',
          kb_ids: Array.isArray(row.kbIds) ? (row.kbIds as string[]) : [],
          created_at: row.createdAt.toISOString(),
          updated_at: row.updatedAt.toISOString(),
          deleted_at: (row.deletedAt as Date).toISOString(),
        })),
        chat_runs: runRows.map((row) => ({
          id: row.id,
          session_id: row.sessionId,
          question: row.question,
          answer: row.answer,
          thinking: row.thinking,
          answer_type: row.answerType as 'rag' | 'direct' | 'no_hit',
          kb_ids: Array.isArray(row.kbIds) ? (row.kbIds as string[]) : [],
          attachment_document_ids: Array.isArray(row.attachmentDocumentIds)
            ? (row.attachmentDocumentIds as string[])
            : [],
          provider_fallback: row.providerFallback,
          status: row.status as BackupChatRunRow['status'],
          citations_json: row.citationsJson,
          error_code: row.errorCode,
          latency_ms: row.latencyMs,
          prompt_tokens: row.promptTokens,
          completion_tokens: row.completionTokens,
          reasoning_tokens: row.reasoningTokens,
          created_at: row.createdAt.toISOString(),
          updated_at: row.updatedAt.toISOString(),
        })),
      },
    },
  };
}

function remapArray(ids: string[], map: Map<string, string>): string[] {
  return ids.map((id) => map.get(id)).filter((id): id is string => Boolean(id));
}

function remapCitations(
  raw: unknown,
  docMap: Map<string, string>,
  kbMap: Map<string, string>,
  chunkMap: Map<string, string>,
): unknown[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return item;
    }
    const copy = { ...(item as Record<string, unknown>) };
    if (typeof copy.kb_id === 'string' && kbMap.has(copy.kb_id)) {
      copy.kb_id = kbMap.get(copy.kb_id);
    }
    if (typeof copy.document_id === 'string' && docMap.has(copy.document_id)) {
      copy.document_id = docMap.get(copy.document_id);
    }
    if (typeof copy.chunk_id === 'string' && chunkMap.has(copy.chunk_id)) {
      copy.chunk_id = chunkMap.get(copy.chunk_id);
    }
    return copy;
  });
}

function collectionOrder(rows: BackupCollectionRow[]): BackupCollectionRow[] {
  const map = new Map(rows.map((row) => [row.id, row]));
  const ordered: BackupCollectionRow[] = [];
  const done = new Set<string>();
  let remaining = [...rows];
  while (remaining.length > 0) {
    const next: BackupCollectionRow[] = [];
    let progressed = false;
    for (const row of remaining) {
      const parentId = row.parent_id;
      if (parentId && map.has(parentId) && !done.has(parentId)) {
        next.push(row);
        continue;
      }
      ordered.push(row);
      done.add(row.id);
      progressed = true;
    }
    if (!progressed) {
      throw new Error('Invalid collection hierarchy in backup');
    }
    remaining = next;
  }
  return ordered;
}

function backupFailure(message: string): AppError {
  return new AppError({
    code: 'BACKUP_IMPORT_FAILED',
    message,
    status: 422,
  });
}

/**
 * Applies a validated settings-level backup in one transaction. Personal
 * settings are replaced; active knowledge bases, documents, conversations and
 * memories are never touched. When the backup carries a `trash` section, the
 * current recycle bin (deleted KBs, top-level deleted documents and deleted
 * chat sessions) is replaced by the imported rows in deleted state.
 */
export async function applyBackupImport(input: {
  userId: string;
  payload: BackupPayload;
  requestId?: string;
}): Promise<ApplyBackupImportResult> {
  const payload = input.payload;
  const trash = payload.data.trash;
  const insertedCleanupJobs = await getDb().transaction(async (tx) => {
    const userRows = await tx
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(eq(users.id, input.userId))
      .limit(1)
      .for('update');
    const user = userRows[0];
    if (!user || user.status !== 'active') {
      throw backupFailure('当前账号状态不可导入备份');
    }

    const oldDeletedKbRows = await tx
      .select({ id: knowledgeBases.id })
      .from(knowledgeBases)
      .where(
        and(
          eq(knowledgeBases.userId, input.userId),
          eq(knowledgeBases.status, 'deleted'),
          isNotNull(knowledgeBases.deletedAt),
        ),
      );
    const oldDeletedKbIds = oldDeletedKbRows.map((row) => row.id);
    const oldDeletedKbSet = new Set(oldDeletedKbIds);

    const cleanupJobIds: string[] = [];
    if (trash !== null) {
      const allDocs = await tx
        .select({
          id: documents.id,
          kbId: documents.kbId,
          deletedAt: documents.deletedAt,
          ossKey: documents.ossKey,
          kbStatus: knowledgeBases.status,
          kbDeletedAt: knowledgeBases.deletedAt,
        })
        .from(documents)
        .innerJoin(knowledgeBases, eq(knowledgeBases.id, documents.kbId))
        .where(eq(documents.userId, input.userId));
      const removedDocs = allDocs.filter(
        (row) =>
          oldDeletedKbSet.has(row.kbId) ||
          (row.deletedAt !== null && row.kbStatus === 'active' && row.kbDeletedAt === null),
      );
      const removedDocIds = removedDocs.map((row) => row.id);
      for (const row of removedDocs) {
        if (!row.ossKey) continue;
        const inserted = await tx
          .insert(cleanupJobs)
          .values({
            userId: input.userId,
            resourceType: 'document',
            resourceId: row.id,
            status: 'queued',
            payloadJson: { oss_key: row.ossKey },
          })
          .onConflictDoNothing()
          .returning({ id: cleanupJobs.id });
        if (inserted[0]) {
          cleanupJobIds.push(inserted[0].id);
        }
      }

      const oldDeletedSessions = await tx
        .select({ id: chatSessions.id })
        .from(chatSessions)
        .where(
          and(
            eq(chatSessions.userId, input.userId),
            eq(chatSessions.status, 'deleted'),
            isNotNull(chatSessions.deletedAt),
          ),
        );
      const oldDeletedSessionIds = oldDeletedSessions.map((row) => row.id);

      if (removedDocIds.length > 0) {
        await tx
          .delete(chunks)
          .where(and(eq(chunks.userId, input.userId), inArray(chunks.documentId, removedDocIds)));
        await tx
          .delete(importJobs)
          .where(
            and(eq(importJobs.userId, input.userId), inArray(importJobs.documentId, removedDocIds)),
          );
      }
      if (oldDeletedKbIds.length > 0) {
        await tx
          .delete(chunks)
          .where(and(eq(chunks.userId, input.userId), inArray(chunks.kbId, oldDeletedKbIds)));
        await tx
          .delete(collections)
          .where(
            and(eq(collections.userId, input.userId), inArray(collections.kbId, oldDeletedKbIds)),
          );
        await tx
          .delete(importJobs)
          .where(
            and(eq(importJobs.userId, input.userId), inArray(importJobs.kbId, oldDeletedKbIds)),
          );
      }
      if (removedDocIds.length > 0) {
        await tx
          .delete(documents)
          .where(and(eq(documents.userId, input.userId), inArray(documents.id, removedDocIds)));
      }
      if (oldDeletedKbIds.length > 0) {
        await tx
          .delete(knowledgeBases)
          .where(
            and(
              eq(knowledgeBases.userId, input.userId),
              inArray(knowledgeBases.id, oldDeletedKbIds),
            ),
          );
      }
      if (oldDeletedSessionIds.length > 0) {
        await tx
          .delete(chatRuns)
          .where(
            and(
              eq(chatRuns.userId, input.userId),
              inArray(chatRuns.sessionId, oldDeletedSessionIds),
            ),
          );
        await tx
          .delete(chatSessions)
          .where(
            and(
              eq(chatSessions.userId, input.userId),
              inArray(chatSessions.id, oldDeletedSessionIds),
            ),
          );
      }
    }

    if (payload.data.user_settings) {
      const settings = payload.data.user_settings;
      await tx.delete(userSettings).where(eq(userSettings.userId, input.userId));
      await tx.insert(userSettings).values({
        userId: input.userId,
        theme: settings.theme,
        fontSize: settings.font_size,
        sendMode: settings.send_mode,
        accent: settings.accent,
        reduceMotion: settings.reduce_motion,
        language: settings.language ?? 'zh-CN',
        timezone: settings.timezone ?? 'Asia/Shanghai',
        updatedAt: new Date(settings.updated_at),
      });
    }

    if (trash !== null) {
      const activeKbRows = await tx
        .select({ id: knowledgeBases.id })
        .from(knowledgeBases)
        .where(
          and(
            eq(knowledgeBases.userId, input.userId),
            eq(knowledgeBases.status, 'active'),
            isNull(knowledgeBases.deletedAt),
          ),
        );
      const activeKbIds = new Set(activeKbRows.map((row) => row.id));

      const kbMap = new Map(trash.knowledge_bases.map((row) => [row.id, randomUUID()]));
      const collectionMap = new Map(trash.collections.map((row) => [row.id, randomUUID()]));
      const docMap = new Map(trash.documents.map((row) => [row.id, randomUUID()]));
      const sessionMap = new Map(trash.chat_sessions.map((row) => [row.id, randomUUID()]));
      const chunkMap = new Map<string, string>();

      if (trash.knowledge_bases.length > 0) {
        await tx.insert(knowledgeBases).values(
          trash.knowledge_bases.map((row) => ({
            id: kbMap.get(row.id)!,
            userId: input.userId,
            name: row.name,
            description: row.description,
            embeddingModelId: null,
            kbType: row.kb_type,
            status: 'deleted' as const,
            settingsJson: row.settings_json,
            createdAt: new Date(row.created_at),
            updatedAt: new Date(row.updated_at),
            deletedAt: new Date(row.deleted_at),
          })),
        );
      }

      const orderedCollections = collectionOrder(trash.collections);
      const collectionKb = new Map(trash.collections.map((row) => [row.id, row.kb_id]));
      for (const row of orderedCollections) {
        const newKbId = kbMap.get(row.kb_id);
        if (!newKbId) {
          throw backupFailure('备份中的文件夹引用了未包含的知识库');
        }
        let newParentId: string | null = null;
        if (row.parent_id && collectionKb.get(row.parent_id) === row.kb_id) {
          newParentId = collectionMap.get(row.parent_id) ?? null;
        }
        await tx.insert(collections).values({
          id: collectionMap.get(row.id)!,
          userId: input.userId,
          kbId: newKbId,
          parentId: newParentId,
          name: row.name,
          createdAt: new Date(row.created_at),
          updatedAt: new Date(row.updated_at),
          deletedAt: new Date(row.deleted_at),
        });
      }

      const chunkCounts = new Map<string, number>();
      for (const row of trash.chunks) {
        chunkCounts.set(row.document_id, (chunkCounts.get(row.document_id) ?? 0) + 1);
      }
      const docKbMap = new Map<string, string>();
      const orphanKbMap = new Map<string, string>();
      for (const row of trash.documents) {
        let newKbId: string;
        let newCollectionId: string | null = null;
        if (kbMap.has(row.kb_id)) {
          newKbId = kbMap.get(row.kb_id)!;
          newCollectionId = row.collection_id
            ? (collectionMap.get(row.collection_id) ?? null)
            : null;
        } else if (activeKbIds.has(row.kb_id)) {
          newKbId = row.kb_id;
          if (row.collection_id) {
            const [collection] = await tx
              .select({ id: collections.id })
              .from(collections)
              .where(
                and(
                  eq(collections.id, row.collection_id),
                  eq(collections.userId, input.userId),
                  eq(collections.kbId, newKbId),
                  isNull(collections.deletedAt),
                ),
              )
              .limit(1);
            newCollectionId = collection?.id ?? null;
          }
        } else {
          const sourceKbName = row.source_kb_name?.trim();
          if (!sourceKbName) {
            throw backupFailure('备份中的回收站资料引用了不存在或未包含的知识库');
          }
          const mappedKbId = orphanKbMap.get(row.kb_id);
          if (mappedKbId) {
            newKbId = mappedKbId;
          } else {
            const [existingKb] = await tx
              .select({ id: knowledgeBases.id })
              .from(knowledgeBases)
              .where(
                and(
                  eq(knowledgeBases.userId, input.userId),
                  eq(knowledgeBases.status, 'active'),
                  isNull(knowledgeBases.deletedAt),
                  eq(knowledgeBases.name, sourceKbName),
                ),
              )
              .limit(1);
            if (existingKb) {
              newKbId = existingKb.id;
            } else {
              newKbId = randomUUID();
              await tx.insert(knowledgeBases).values({
                id: newKbId,
                userId: input.userId,
                name: sourceKbName,
                description: null,
                embeddingModelId: null,
                kbType: 'dataset',
                status: 'active',
                settingsJson: {},
              });
            }
            orphanKbMap.set(row.kb_id, newKbId);
            activeKbIds.add(newKbId);
          }
        }
        const normalizeFailed = row.status === 'pending' || row.status === 'processing';
        await tx.insert(documents).values({
          id: docMap.get(row.id)!,
          userId: input.userId,
          kbId: newKbId,
          collectionId: newCollectionId,
          name: row.name,
          docType: row.doc_type,
          format: row.format,
          mimeType: row.mime_type,
          sizeBytes: row.size_bytes,
          source: row.source,
          sourceRef: row.source_ref,
          ossKey: null,
          contentHash: null,
          rawText: row.raw_text,
          parseConfigJson: row.parse_config_json,
          status: normalizeFailed ? 'failed' : row.status,
          errorCode: normalizeFailed ? 'IMPORT_FAILED' : row.error_code,
          errorMessage: normalizeFailed ? '备份导入后待重建索引' : row.error_message,
          chunkCount: chunkCounts.get(row.id) ?? 0,
          tags: row.tags,
          isDisabled: row.is_disabled,
          createdAt: new Date(row.created_at),
          updatedAt: new Date(row.updated_at),
          deletedAt: new Date(row.deleted_at),
        });
        docKbMap.set(row.id, newKbId);
      }

      for (const row of trash.chunks) {
        const newDocId = docMap.get(row.document_id);
        const newKbId = docKbMap.get(row.document_id);
        if (!newDocId || !newKbId) {
          throw backupFailure('备份中的分块引用了未包含的资料或知识库');
        }
        const newChunkId = randomUUID();
        chunkMap.set(row.id, newChunkId);
        await tx.insert(chunks).values({
          id: newChunkId,
          userId: input.userId,
          documentId: newDocId,
          kbId: newKbId,
          chunkIndex: row.chunk_index,
          text: row.text,
          tokenCount: row.token_count,
          tags: row.tags,
          metadataJson: row.metadata_json,
          enabled: row.enabled,
          contentHash: row.content_hash,
          indexStatus: 'stale',
          createdAt: new Date(row.created_at),
          updatedAt: new Date(row.updated_at),
          deletedAt: new Date(row.deleted_at),
        });
      }

      const remapTrashKbIds = (ids: string[]): string[] => {
        const mapped = ids
          .map((id) => kbMap.get(id) ?? (activeKbIds.has(id) ? id : null))
          .filter((id): id is string => Boolean(id));
        return [...new Set(mapped)];
      };

      if (trash.chat_sessions.length > 0) {
        await tx.insert(chatSessions).values(
          trash.chat_sessions.map((row) => ({
            id: sessionMap.get(row.id)!,
            userId: input.userId,
            title: row.title,
            status: 'deleted' as const,
            kbIds: remapTrashKbIds(row.kb_ids),
            createdAt: new Date(row.created_at),
            updatedAt: new Date(row.updated_at),
            deletedAt: new Date(row.deleted_at),
          })),
        );
      }

      for (const row of trash.chat_runs) {
        const newSessionId = sessionMap.get(row.session_id);
        if (!newSessionId) {
          throw backupFailure('备份中的回答引用了未包含的会话');
        }
        await tx.insert(chatRuns).values({
          id: randomUUID(),
          userId: input.userId,
          sessionId: newSessionId,
          question: row.question,
          answer: row.answer,
          thinking: row.thinking,
          answerType: row.answer_type,
          kbIds: remapTrashKbIds(row.kb_ids),
          attachmentDocumentIds: remapArray(row.attachment_document_ids, docMap),
          modelId: null,
          providerFallback: row.provider_fallback,
          status: row.status,
          citationsJson: remapCitations(row.citations_json, docMap, kbMap, chunkMap),
          errorCode: row.error_code,
          latencyMs: row.latency_ms,
          promptTokens: row.prompt_tokens,
          completionTokens: row.completion_tokens,
          reasoningTokens: row.reasoning_tokens,
          createdAt: new Date(row.created_at),
          updatedAt: new Date(row.updated_at),
        });
      }
    }

    return cleanupJobIds;
  });

  await enqueueCleanupJobsBestEffort(insertedCleanupJobs, input.requestId);
  return {
    counts: {
      user_settings: payload.data.user_settings ? 1 : 0,
      trash_knowledge_bases: trash?.knowledge_bases.length ?? 0,
      trash_documents: trash?.documents.length ?? 0,
      trash_chat_sessions: trash?.chat_sessions.length ?? 0,
    },
    oldCleanupJobs: insertedCleanupJobs.length,
  };
}

function backupObjectKey(prefix: string, userId: string): string {
  return buildUserDocumentObjectKey({ prefix, userId, extension: 'json' }).replace(
    '/documents/',
    '/backups/',
  );
}

function safeJobError(
  error: unknown,
  kind: 'export' | 'import',
): { code: string; message: string } {
  if (error instanceof AppError) {
    if (
      error.code === 'BACKUP_DECRYPT_FAILED' ||
      error.code === 'BACKUP_INVALID_FILE' ||
      error.code === 'BACKUP_IMPORT_FAILED' ||
      error.code === 'ENCRYPTION_FAILED'
    ) {
      return { code: error.code, message: error.message };
    }
  }
  return kind === 'export'
    ? { code: 'INTERNAL_ERROR', message: '备份导出失败，请稍后重试' }
    : { code: 'BACKUP_IMPORT_FAILED', message: '备份导入失败，原有数据已保留' };
}

async function clearSecretOptions(
  options: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { password_ciphertext: _secret, ...rest } = options;
  void _secret;
  return rest;
}

/** Processes one persisted backup job through BullMQ with no automatic retries. */
export async function processBackupJob(input: {
  jobId: string;
  requestId?: string;
  storage?: PrivateObjectStorage;
}): Promise<{ status: 'succeeded' | 'failed' | 'skipped'; errorCode?: string }> {
  const db = getDb();
  const config = getServerConfig();
  const storage = input.storage ?? createPrivateObjectStorage(config);
  const locked = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(backupJobs)
      .where(eq(backupJobs.id, input.jobId))
      .limit(1)
      .for('update');
    if (!row || (row.status !== 'queued' && row.status !== 'running')) {
      return null;
    }
    const [updated] = await tx
      .update(backupJobs)
      .set({ status: 'running', errorCode: null, errorMessage: null })
      .where(eq(backupJobs.id, row.id))
      .returning();
    return updated ?? null;
  });
  if (!locked) {
    return { status: 'skipped' };
  }
  const options = asRecord(locked.optionsJson);
  let storedKey: string | null = locked.ossKey;
  try {
    if (locked.kind === 'export') {
      const includeTrash = options.include_trash === true;
      const payload = await buildBackupPayload({ userId: locked.userId, includeTrash });
      let output: Buffer = Buffer.from(JSON.stringify(payload), 'utf8');
      if (locked.encryption === 'aes256gcm') {
        const cipherText = options.password_ciphertext;
        if (typeof cipherText !== 'string' || cipherText.length === 0) {
          throw new AppError({
            code: 'ENCRYPTION_FAILED',
            message: '导出任务缺少密码材料',
            status: 500,
          });
        }
        const password = decryptBackupPassword(cipherText);
        output = await encryptBackupPayload(output, password);
      }
      const key = backupObjectKey(config.oss.prefix, locked.userId);
      await storage.putObject({ key, body: output, contentType: 'application/json' });
      storedKey = key;
      const finished = await db.transaction(async (tx) => {
        const updated = await tx
          .update(backupJobs)
          .set({
            status: 'succeeded',
            ossKey: key,
            fileSizeBytes: output.byteLength,
            errorCode: null,
            errorMessage: null,
            optionsJson: await clearSecretOptions(options),
            finishedAt: new Date(),
          })
          .where(and(eq(backupJobs.id, locked.id), eq(backupJobs.status, 'running')))
          .returning({ id: backupJobs.id });
        return updated.length > 0;
      });
      if (!finished) {
        await storage.deleteObject(key).catch(() => {});
        return { status: 'skipped' };
      }
      getLogger().info({
        event: 'backup.export_succeeded',
        msg: 'backup export completed',
        job_id: locked.id,
        actor_user_id: locked.userId,
        encryption: locked.encryption,
        file_size_bytes: output.byteLength,
        request_id: input.requestId,
      });
      return { status: 'succeeded' };
    }

    if (!locked.ossKey) {
      throw new AppError({
        code: 'BACKUP_INVALID_FILE',
        message: '导入文件不存在',
        status: 422,
      });
    }
    const fileBuffer = await storage.getObject(locked.ossKey);
    const cipherText = options.password_ciphertext;
    const password =
      typeof cipherText === 'string' && cipherText.length > 0
        ? decryptBackupPassword(cipherText)
        : null;
    const decoded = await decodeBackupFile(fileBuffer, password);
    const applied = await applyBackupImport({
      userId: locked.userId,
      payload: decoded.payload,
      requestId: input.requestId,
    });
    await storage.deleteObject(locked.ossKey).catch(() => {});
    storedKey = null;
    const finished = await db.transaction(async (tx) => {
      const updated = await tx
        .update(backupJobs)
        .set({
          status: 'succeeded',
          ossKey: null,
          errorCode: null,
          errorMessage: null,
          optionsJson: await clearSecretOptions(options),
          finishedAt: new Date(),
        })
        .where(and(eq(backupJobs.id, locked.id), eq(backupJobs.status, 'running')))
        .returning({ id: backupJobs.id });
      return updated.length > 0;
    });
    if (!finished) {
      return { status: 'skipped' };
    }
    getLogger().info({
      event: 'backup.import_succeeded',
      msg: 'backup import completed',
      job_id: locked.id,
      actor_user_id: locked.userId,
      user_settings: applied.counts.user_settings,
      trash_knowledge_bases: applied.counts.trash_knowledge_bases,
      trash_documents: applied.counts.trash_documents,
      trash_chat_sessions: applied.counts.trash_chat_sessions,
      old_cleanup_jobs: applied.oldCleanupJobs,
      request_id: input.requestId,
    });
    return { status: 'succeeded' };
  } catch (error) {
    const mapped = safeJobError(error, locked.kind as 'export' | 'import');
    if (storedKey) {
      await storage.deleteObject(storedKey).catch(() => {});
    }
    await db
      .update(backupJobs)
      .set({
        status: 'failed',
        ossKey: null,
        errorCode: mapped.code,
        errorMessage: mapped.message,
        optionsJson: await clearSecretOptions(options),
        finishedAt: new Date(),
      })
      .where(and(eq(backupJobs.id, locked.id), eq(backupJobs.status, 'running')));
    getLogger().warn({
      event: locked.kind === 'export' ? 'backup.export_failed' : 'backup.import_failed',
      msg: 'backup job failed',
      job_id: locked.id,
      actor_user_id: locked.userId,
      error_code: mapped.code,
      request_id: input.requestId,
    });
    return { status: 'failed', errorCode: mapped.code };
  }
}
