import 'server-only';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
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
  memories,
  modelBindings,
  models,
  modelServices,
  userSettings,
  users,
} from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { createDocumentReindex } from '@/lib/ingestion/reindex';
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
  type BackupCollectionRow,
  type BackupPayload,
} from './validation';

export interface ApplyBackupImportResult {
  counts: {
    knowledge_bases: number;
    collections: number;
    documents: number;
    chunks: number;
    chat_sessions: number;
    chat_runs: number;
    memories: number;
    user_settings: number;
  };
  reindexRequested: number;
  oldCleanupJobs: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function toIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function chunkCountsByDocument(payload: BackupPayload): Map<string, number> {
  const counts = new Map<string, number>();
  for (const chunk of payload.data.chunks) {
    counts.set(chunk.document_id, (counts.get(chunk.document_id) ?? 0) + 1);
  }
  return counts;
}

/**
 * Reads the user's active data (plus optional top-level trash) and returns the
 * canonical backup payload. Excludes model configuration, API keys, vectors,
 * OSS raw objects, cookies, SMTP config, usage and audit logs.
 */
export async function buildBackupPayload(input: {
  userId: string;
  includeTrash: boolean;
}): Promise<BackupPayload> {
  const db = getDb();
  const userId = input.userId;
  const includeTrash = input.includeTrash;

  const allKbs = await db
    .select()
    .from(knowledgeBases)
    .where(eq(knowledgeBases.userId, userId))
    .orderBy(asc(knowledgeBases.createdAt), asc(knowledgeBases.id));
  const selectedKbs = allKbs.filter((kb) => {
    if (kb.status === 'deleting') {
      return false;
    }
    if (includeTrash) {
      return kb.status === 'active' || kb.status === 'deleted';
    }
    return kb.status === 'active' && kb.deletedAt === null;
  });
  const kbDeleted = new Map(
    selectedKbs.map((kb) => [kb.id, kb.status === 'deleted' || kb.deletedAt !== null]),
  );
  const kbIds = selectedKbs.map((kb) => kb.id);

  const collectionRows =
    kbIds.length > 0
      ? await db
          .select()
          .from(collections)
          .where(and(eq(collections.userId, userId), inArray(collections.kbId, kbIds)))
          .orderBy(asc(collections.createdAt), asc(collections.id))
      : [];
  const selectedCollections = collectionRows.filter((row) => {
    if (kbDeleted.get(row.kbId)) {
      return true;
    }
    return row.deletedAt === null;
  });

  const documentRows =
    kbIds.length > 0
      ? await db
          .select()
          .from(documents)
          .where(and(eq(documents.userId, userId), inArray(documents.kbId, kbIds)))
          .orderBy(asc(documents.createdAt), asc(documents.id))
      : [];
  const selectedDocuments = documentRows.filter((row) => {
    if (kbDeleted.get(row.kbId)) {
      return true;
    }
    if (includeTrash) {
      return true;
    }
    return row.deletedAt === null;
  });
  const docIds = selectedDocuments.map((row) => row.id);
  const selectedDocDeleted = new Map(
    selectedDocuments.map((row) => [
      row.id,
      row.deletedAt !== null || Boolean(kbDeleted.get(row.kbId)),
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
  const selectedChunks = chunkRows.filter((row) => {
    if (selectedDocDeleted.get(row.documentId)) {
      return true;
    }
    return row.deletedAt === null;
  });
  const chunkCountMap = new Map<string, number>();
  for (const row of selectedChunks) {
    chunkCountMap.set(row.documentId, (chunkCountMap.get(row.documentId) ?? 0) + 1);
  }

  const sessionRows = await db
    .select()
    .from(chatSessions)
    .where(eq(chatSessions.userId, userId))
    .orderBy(asc(chatSessions.createdAt), asc(chatSessions.id));
  const selectedSessions = includeTrash
    ? sessionRows
    : sessionRows.filter((row) => row.deletedAt === null);
  const sessionIds = selectedSessions.map((row) => row.id);
  const runRows =
    sessionIds.length > 0
      ? await db
          .select()
          .from(chatRuns)
          .where(and(eq(chatRuns.userId, userId), inArray(chatRuns.sessionId, sessionIds)))
          .orderBy(asc(chatRuns.createdAt), asc(chatRuns.id))
      : [];

  const memoryRows = await db
    .select()
    .from(memories)
    .where(eq(memories.userId, userId))
    .orderBy(asc(memories.createdAt), asc(memories.id));
  const selectedMemories = includeTrash
    ? memoryRows
    : memoryRows.filter((row) => row.deletedAt === null);

  const [settingsRow] = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);

  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: new Date().toISOString(),
    include_trash: includeTrash,
    data: {
      knowledge_bases: selectedKbs.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        kb_type: row.kbType as 'dataset' | 'website' | 'api',
        status: row.status as 'active' | 'deleted',
        settings_json: asRecord(row.settingsJson),
        created_at: row.createdAt.toISOString(),
        updated_at: row.updatedAt.toISOString(),
        deleted_at: toIso(row.deletedAt),
      })),
      collections: selectedCollections.map((row) => ({
        id: row.id,
        kb_id: row.kbId,
        parent_id: row.parentId,
        name: row.name,
        created_at: row.createdAt.toISOString(),
        updated_at: row.updatedAt.toISOString(),
        deleted_at: toIso(row.deletedAt),
      })),
      documents: selectedDocuments.map((row) => ({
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
        deleted_at: toIso(row.deletedAt),
      })),
      chunks: selectedChunks.map((row) => ({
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
        deleted_at: toIso(row.deletedAt),
      })),
      chat_sessions: selectedSessions.map((row) => ({
        id: row.id,
        title: row.title,
        status: row.status as 'active' | 'deleted',
        kb_ids: Array.isArray(row.kbIds) ? (row.kbIds as string[]) : [],
        created_at: row.createdAt.toISOString(),
        updated_at: row.updatedAt.toISOString(),
        deleted_at: toIso(row.deletedAt),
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
        status: row.status as BackupPayload['data']['chat_runs'][number]['status'],
        citations_json: row.citationsJson,
        error_code: row.errorCode,
        latency_ms: row.latencyMs,
        prompt_tokens: row.promptTokens,
        completion_tokens: row.completionTokens,
        reasoning_tokens: row.reasoningTokens,
        created_at: row.createdAt.toISOString(),
        updated_at: row.updatedAt.toISOString(),
      })),
      memories: selectedMemories.map((row) => ({
        id: row.id,
        content: row.content,
        enabled: row.enabled,
        source_run_id: row.sourceRunId,
        created_at: row.createdAt.toISOString(),
        updated_at: row.updatedAt.toISOString(),
        deleted_at: toIso(row.deletedAt),
      })),
      user_settings: settingsRow
        ? {
            theme: settingsRow.theme as 'light' | 'dark' | 'system',
            font_size: settingsRow.fontSize,
            send_mode: settingsRow.sendMode as 'enter' | 'ctrl_enter',
            accent: settingsRow.accent as 'indigo' | 'blue' | 'teal' | 'violet' | 'rose',
            reduce_motion: settingsRow.reduceMotion,
            language: settingsRow.language as 'zh-CN' | 'zh-TW' | 'en-US',
            timezone: settingsRow.timezone,
            updated_at: settingsRow.updatedAt.toISOString(),
          }
        : null,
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

async function hasConfiguredEmbeddingBinding(userId: string): Promise<boolean> {
  const [row] = await getDb()
    .select({ id: modelBindings.id })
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
        eq(modelBindings.bindingKey, 'embedding'),
        eq(models.modelType, 'embedding'),
        isNull(models.deletedAt),
        eq(models.enabled, true),
        isNull(modelServices.deletedAt),
        eq(modelServices.status, 'active'),
      ),
    )
    .limit(1);
  return Boolean(row);
}

function backupFailure(message: string): AppError {
  return new AppError({
    code: 'BACKUP_IMPORT_FAILED',
    message,
    status: 422,
  });
}

/**
 * Applies a validated backup payload in one transaction: captures old OSS keys
 * for asynchronous cleanup, clears current KB/document/chunk/session/run/memory/
 * settings rows, remaps all IDs (preventing cross-user ID collisions), inserts
 * the backup data with chunks marked stale, and selects active documents that
 * can be automatically queued for reindexing.
 */
export async function applyBackupImport(input: {
  userId: string;
  payload: BackupPayload;
  requestId?: string;
}): Promise<ApplyBackupImportResult> {
  const payload = input.payload;
  const counts = chunkCountsByDocument(payload);
  const result = await getDb().transaction(async (tx) => {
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

    const oldDocs = await tx
      .select({ id: documents.id, ossKey: documents.ossKey })
      .from(documents)
      .where(and(eq(documents.userId, input.userId), isNull(documents.deletedAt)));
    const oldDocsWithKeys = oldDocs.filter((row) => Boolean(row.ossKey));
    const insertedCleanupJobs: string[] = [];
    for (const row of oldDocsWithKeys) {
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
        insertedCleanupJobs.push(inserted[0].id);
      }
    }

    await tx.delete(importJobs).where(eq(importJobs.userId, input.userId));
    await tx.delete(chunks).where(eq(chunks.userId, input.userId));
    await tx.delete(documents).where(eq(documents.userId, input.userId));
    await tx.delete(collections).where(eq(collections.userId, input.userId));
    await tx.delete(knowledgeBases).where(eq(knowledgeBases.userId, input.userId));
    await tx.delete(chatSessions).where(eq(chatSessions.userId, input.userId));
    await tx.delete(memories).where(eq(memories.userId, input.userId));
    await tx.delete(userSettings).where(eq(userSettings.userId, input.userId));

    const kbMap = new Map(payload.data.knowledge_bases.map((row) => [row.id, randomUUID()]));
    const collectionMap = new Map(payload.data.collections.map((row) => [row.id, randomUUID()]));
    const docMap = new Map(payload.data.documents.map((row) => [row.id, randomUUID()]));
    const chunkMap = new Map(payload.data.chunks.map((row) => [row.id, randomUUID()]));
    const sessionMap = new Map(payload.data.chat_sessions.map((row) => [row.id, randomUUID()]));
    const runMap = new Map(payload.data.chat_runs.map((row) => [row.id, randomUUID()]));
    const memoryMap = new Map(payload.data.memories.map((row) => [row.id, randomUUID()]));

    if (payload.data.knowledge_bases.length > 0) {
      await tx.insert(knowledgeBases).values(
        payload.data.knowledge_bases.map((row) => ({
          id: kbMap.get(row.id)!,
          userId: input.userId,
          name: row.name,
          description: row.description,
          embeddingModelId: null,
          kbType: row.kb_type,
          status: row.status,
          settingsJson: row.settings_json,
          createdAt: new Date(row.created_at),
          updatedAt: new Date(row.updated_at),
          deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
        })),
      );
    }

    const orderedCollections = collectionOrder(payload.data.collections);
    const collectionKb = new Map(payload.data.collections.map((row) => [row.id, row.kb_id]));
    for (const row of orderedCollections) {
      const newKbId = kbMap.get(row.kb_id);
      if (!newKbId) {
        throw backupFailure('备份中的分块/资料引用了不存在或未包含的知识库');
      }
      let newParentId: string | null = null;
      if (row.parent_id) {
        const parentKb = collectionKb.get(row.parent_id);
        if (parentKb === row.kb_id) {
          newParentId = collectionMap.get(row.parent_id) ?? null;
        }
      }
      await tx.insert(collections).values({
        id: collectionMap.get(row.id)!,
        userId: input.userId,
        kbId: newKbId,
        parentId: newParentId,
        name: row.name,
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
        deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
      });
    }

    for (const row of payload.data.documents) {
      const newKbId = kbMap.get(row.kb_id);
      if (!newKbId) {
        throw backupFailure('备份中的资料引用了未包含的知识库');
      }
      const rawCollectionId = row.collection_id ? collectionMap.get(row.collection_id) : null;
      const importedChunkCount = counts.get(row.id) ?? 0;
      const normalizeFailed = row.status === 'pending' || row.status === 'processing';
      await tx.insert(documents).values({
        id: docMap.get(row.id)!,
        userId: input.userId,
        kbId: newKbId,
        collectionId: rawCollectionId ?? null,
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
        chunkCount: importedChunkCount,
        tags: row.tags,
        isDisabled: row.is_disabled,
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
        deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
      });
    }

    for (const row of payload.data.chunks) {
      const newDocId = docMap.get(row.document_id);
      const newKbId = kbMap.get(row.kb_id);
      if (!newDocId || !newKbId) {
        throw backupFailure('备份中的分块引用了未包含的资料或知识库');
      }
      await tx.insert(chunks).values({
        id: chunkMap.get(row.id)!,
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
        deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
      });
    }

    if (payload.data.chat_sessions.length > 0) {
      await tx.insert(chatSessions).values(
        payload.data.chat_sessions.map((row) => ({
          id: sessionMap.get(row.id)!,
          userId: input.userId,
          title: row.title,
          status: row.status,
          kbIds: remapArray(row.kb_ids, kbMap),
          createdAt: new Date(row.created_at),
          updatedAt: new Date(row.updated_at),
          deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
        })),
      );
    }

    for (const row of payload.data.chat_runs) {
      const newSessionId = sessionMap.get(row.session_id);
      if (!newSessionId) {
        throw backupFailure('备份中的回答引用了未包含的会话');
      }
      await tx.insert(chatRuns).values({
        id: runMap.get(row.id)!,
        userId: input.userId,
        sessionId: newSessionId,
        question: row.question,
        answer: row.answer,
        thinking: row.thinking,
        answerType: row.answer_type,
        kbIds: remapArray(row.kb_ids, kbMap),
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

    for (const row of payload.data.memories) {
      const newSourceRunId = row.source_run_id ? (runMap.get(row.source_run_id) ?? null) : null;
      await tx.insert(memories).values({
        id: memoryMap.get(row.id)!,
        userId: input.userId,
        content: row.content,
        enabled: row.enabled,
        sourceRunId: newSourceRunId,
        createdAt: new Date(row.created_at),
        updatedAt: new Date(row.updated_at),
        deletedAt: row.deleted_at ? new Date(row.deleted_at) : null,
      });
    }

    if (payload.data.user_settings) {
      const settings = payload.data.user_settings;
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

    const activeKbIds = new Set<string>(
      payload.data.knowledge_bases
        .filter((row) => row.status === 'active' && row.deleted_at === null)
        .map((row) => kbMap.get(row.id)!),
    );
    const reindexTargets = payload.data.documents
      .filter((row) => {
        const newKbId = kbMap.get(row.kb_id);
        return (
          Boolean(newKbId) &&
          activeKbIds.has(newKbId as string) &&
          row.deleted_at === null &&
          Boolean(row.raw_text && row.raw_text.trim().length > 0) &&
          (counts.get(row.id) ?? 0) > 0
        );
      })
      .map((row) => docMap.get(row.id)!);

    return {
      counts: {
        knowledge_bases: payload.data.knowledge_bases.length,
        collections: payload.data.collections.length,
        documents: payload.data.documents.length,
        chunks: payload.data.chunks.length,
        chat_sessions: payload.data.chat_sessions.length,
        chat_runs: payload.data.chat_runs.length,
        memories: payload.data.memories.length,
        user_settings: payload.data.user_settings ? 1 : 0,
      },
      reindexTargets,
      oldCleanupJobs: insertedCleanupJobs,
    };
  });

  await enqueueCleanupJobsBestEffort(result.oldCleanupJobs, input.requestId);
  let reindexRequested = 0;
  if (result.reindexTargets.length > 0 && (await hasConfiguredEmbeddingBinding(input.userId))) {
    const config = getServerConfig();
    for (const documentId of result.reindexTargets) {
      try {
        await createDocumentReindex({
          requestId: input.requestId ?? `backup-import-${documentId}`,
          userId: input.userId,
          documentId,
          chunkSize: config.rag.chunkSize,
          chunkOverlap: config.rag.chunkOverlap,
          idempotencyKey: null,
          requestHash: 'backup_import_reindex',
        });
        reindexRequested += 1;
      } catch (error) {
        getLogger().warn({
          event: 'backup.import_reindex_enqueue_failed',
          msg: 'failed to queue automatic reindex after backup import',
          document_id: documentId,
          error_code: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
        });
      }
    }
  }
  return {
    counts: result.counts,
    reindexRequested,
    oldCleanupJobs: result.oldCleanupJobs.length,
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
      knowledge_bases: applied.counts.knowledge_bases,
      documents: applied.counts.documents,
      chunks: applied.counts.chunks,
      chat_sessions: applied.counts.chat_sessions,
      chat_runs: applied.counts.chat_runs,
      memories: applied.counts.memories,
      reindex_requested: applied.reindexRequested,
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
