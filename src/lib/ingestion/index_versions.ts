import 'server-only';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { getDb, type Database } from '@/lib/db/client';
import { chunks, documents, importJobs, indexVersions } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { countMainChunks } from './chunk_layers';

/**
 * 文档级索引版本回溯（GB/Z 253—2026 6.5.4 b）。
 *
 * 每次导入 / 重建 / 分块重建成功提交后，在同一事务里为当前分块集生成一条快照
 * 记录（version_no 从 1 递增）。回滚到历史版本时用快照原子重建 chunks 并追加一条
 * restored_from_version 记录，不删除历史版本，从而可继续回滚或再前进。
 */

type IndexVersionTx = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface IndexVersionChunkSnapshot {
  chunk_index: number;
  text: string;
  token_count: number | null;
  tags: string[];
  metadata_json: Record<string, unknown>;
  enabled: boolean;
  content_hash: string;
  embedding_text: string | null;
  embedding_flex_text?: string | null;
  embedding_dimension?: number | null;
  index_status: string;
}

export interface IndexVersionDto {
  id: string;
  document_id: string;
  kb_id: string;
  version_no: number;
  restored_from_version: number | null;
  chunk_count: number;
  parse_config_json: Record<string, unknown>;
  created_at: string;
}

export interface IndexVersionListResult {
  items: IndexVersionDto[];
}

export interface IndexVersionRestoreResult {
  restored_from_version: number;
  version: IndexVersionDto;
}

function indexVersionDto(row: typeof indexVersions.$inferSelect): IndexVersionDto {
  return {
    id: row.id,
    document_id: row.documentId,
    kb_id: row.kbId,
    version_no: row.versionNo,
    restored_from_version: row.restoredFromVersion ?? null,
    chunk_count: row.chunkCount,
    parse_config_json:
      row.parseConfigJson &&
      typeof row.parseConfigJson === 'object' &&
      !Array.isArray(row.parseConfigJson)
        ? (row.parseConfigJson as Record<string, unknown>)
        : {},
    created_at: row.createdAt.toISOString(),
  };
}

function documentNotFound(): AppError {
  return new AppError({
    code: 'DOCUMENT_NOT_FOUND',
    message: '资料不存在或已被删除',
    status: 404,
  });
}

function versionNotFound(): AppError {
  return new AppError({
    code: 'RESOURCE_NOT_FOUND',
    message: '索引版本不存在',
    status: 404,
  });
}

function snapshotChunks(value: unknown): IndexVersionChunkSnapshot[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const result: IndexVersionChunkSnapshot[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    if (
      typeof record.chunk_index !== 'number' ||
      typeof record.text !== 'string' ||
      typeof record.content_hash !== 'string'
    ) {
      continue;
    }
    result.push({
      chunk_index: record.chunk_index,
      text: record.text,
      token_count: typeof record.token_count === 'number' ? record.token_count : null,
      tags: Array.isArray(record.tags)
        ? record.tags.filter((tag): tag is string => typeof tag === 'string')
        : [],
      metadata_json:
        record.metadata_json &&
        typeof record.metadata_json === 'object' &&
        !Array.isArray(record.metadata_json)
          ? (record.metadata_json as Record<string, unknown>)
          : {},
      enabled: record.enabled !== false,
      content_hash: record.content_hash,
      embedding_text: typeof record.embedding_text === 'string' ? record.embedding_text : null,
      embedding_flex_text:
        typeof record.embedding_flex_text === 'string' ? record.embedding_flex_text : null,
      embedding_dimension:
        typeof record.embedding_dimension === 'number' ? record.embedding_dimension : null,
      index_status: typeof record.index_status === 'string' ? record.index_status : 'indexed',
    });
  }
  return result;
}

/**
 * 读取当前文档全部分块（含 halfvec 文本表示）并追加一个版本快照。
 * 必须在已锁定文档行的事务内调用，保证 version_no 不重号且与分块写入一致。
 */
export async function captureIndexVersion(
  tx: IndexVersionTx,
  input: {
    userId: string;
    documentId: string;
    kbId: string;
    parseConfigJson: Record<string, unknown>;
    restoredFromVersion?: number | null;
  },
): Promise<{ id: string; versionNo: number; chunkCount: number }> {
  const rows = await tx
    .select({
      chunkIndex: chunks.chunkIndex,
      text: chunks.text,
      tokenCount: chunks.tokenCount,
      tags: chunks.tags,
      metadataJson: chunks.metadataJson,
      enabled: chunks.enabled,
      contentHash: chunks.contentHash,
      indexStatus: chunks.indexStatus,
      embeddingText: sql<string | null>`${chunks.embedding}::text`,
      embeddingFlexText: sql<string | null>`${chunks.embeddingFlex}::text`,
      embeddingDimension: chunks.embeddingDimension,
    })
    .from(chunks)
    .where(
      and(
        eq(chunks.userId, input.userId),
        eq(chunks.documentId, input.documentId),
        isNull(chunks.deletedAt),
      ),
    )
    .orderBy(chunks.chunkIndex);
  const snapshot: IndexVersionChunkSnapshot[] = rows.map((row) => ({
    chunk_index: row.chunkIndex,
    text: row.text,
    token_count: row.tokenCount,
    tags: Array.isArray(row.tags) ? row.tags : [],
    metadata_json:
      row.metadataJson && typeof row.metadataJson === 'object' && !Array.isArray(row.metadataJson)
        ? (row.metadataJson as Record<string, unknown>)
        : {},
    enabled: row.enabled,
    content_hash: row.contentHash,
    embedding_text: row.embeddingText,
    embedding_flex_text: row.embeddingFlexText,
    embedding_dimension: row.embeddingDimension,
    index_status: row.indexStatus,
  }));
  const [maxRow] = await tx
    .select({ maxVersion: sql<number>`coalesce(max(${indexVersions.versionNo}), 0)::int` })
    .from(indexVersions)
    .where(
      and(eq(indexVersions.userId, input.userId), eq(indexVersions.documentId, input.documentId)),
    );
  const versionNo = Number(maxRow?.maxVersion ?? 0) + 1;
  const [created] = await tx
    .insert(indexVersions)
    .values({
      userId: input.userId,
      documentId: input.documentId,
      kbId: input.kbId,
      versionNo,
      restoredFromVersion: input.restoredFromVersion ?? null,
      chunkCount: snapshot.length,
      parseConfigJson: input.parseConfigJson,
      chunksJson: snapshot,
    })
    .returning({ id: indexVersions.id });
  if (!created) {
    throw new Error('Index version insert returned no row');
  }
  return { id: created.id, versionNo, chunkCount: snapshot.length };
}

async function findOwnedDocument(
  executor: IndexVersionTx | Database,
  userId: string,
  documentId: string,
  lock = false,
) {
  const query = executor
    .select({
      id: documents.id,
      kbId: documents.kbId,
      status: documents.status,
      parseConfigJson: documents.parseConfigJson,
    })
    .from(documents)
    .where(
      and(eq(documents.id, documentId), eq(documents.userId, userId), isNull(documents.deletedAt)),
    )
    .limit(1);
  const [doc] = lock ? await query.for('update') : await query;
  return doc ?? null;
}

/** Lists index versions of one owned document, newest first (metadata only). */
export async function listDocumentIndexVersions(
  userId: string,
  documentId: string,
): Promise<IndexVersionListResult> {
  const doc = await findOwnedDocument(getDb(), userId, documentId);
  if (!doc) {
    throw documentNotFound();
  }
  const rows = await getDb()
    .select({
      id: indexVersions.id,
      documentId: indexVersions.documentId,
      kbId: indexVersions.kbId,
      versionNo: indexVersions.versionNo,
      restoredFromVersion: indexVersions.restoredFromVersion,
      chunkCount: indexVersions.chunkCount,
      parseConfigJson: indexVersions.parseConfigJson,
      createdAt: indexVersions.createdAt,
    })
    .from(indexVersions)
    .where(and(eq(indexVersions.userId, userId), eq(indexVersions.documentId, documentId)))
    .orderBy(desc(indexVersions.versionNo))
    .limit(100);
  return {
    items: rows.map((row) => indexVersionDto(row as typeof indexVersions.$inferSelect)),
  };
}

/**
 * Restores one document to a historical index version.
 *
 * Locks the document row, rejects while an import/reindex job is active, replaces
 * the live chunks with the snapshot, and appends a new version that records the
 * restore source so the operation itself is auditable and reversible.
 */
export async function restoreDocumentIndexVersion(input: {
  requestId: string;
  userId: string;
  documentId: string;
  versionNo: number;
}): Promise<IndexVersionRestoreResult> {
  const result = await getDb().transaction(async (tx) => {
    const doc = await findOwnedDocument(tx, input.userId, input.documentId, true);
    if (!doc) {
      throw documentNotFound();
    }
    const [activeJob] = await tx
      .select({ id: importJobs.id })
      .from(importJobs)
      .where(
        and(
          eq(importJobs.userId, input.userId),
          eq(importJobs.documentId, input.documentId),
          isNull(importJobs.deletedAt),
          sql`${importJobs.status} IN ('queued', 'running')`,
        ),
      )
      .limit(1);
    if (activeJob || doc.status === 'processing') {
      throw new AppError({
        code: 'CONFLICT',
        message: '资料有进行中的导入或重建任务，暂不能回滚索引版本',
        status: 409,
      });
    }
    const [target] = await tx
      .select()
      .from(indexVersions)
      .where(
        and(
          eq(indexVersions.userId, input.userId),
          eq(indexVersions.documentId, input.documentId),
          eq(indexVersions.versionNo, input.versionNo),
        ),
      )
      .limit(1);
    if (!target) {
      throw versionNotFound();
    }
    const snapshot = snapshotChunks(target.chunksJson);
    await tx
      .delete(chunks)
      .where(and(eq(chunks.userId, input.userId), eq(chunks.documentId, input.documentId)));
    for (const chunk of snapshot) {
      const dimension = chunk.embedding_dimension ?? null;
      const useFlexStorage =
        dimension !== null && dimension !== 2048 && chunk.embedding_flex_text != null;
      await tx.insert(chunks).values({
        userId: input.userId,
        documentId: input.documentId,
        kbId: target.kbId,
        chunkIndex: chunk.chunk_index,
        text: chunk.text,
        tokenCount: chunk.token_count,
        tags: chunk.tags,
        metadataJson: chunk.metadata_json,
        enabled: chunk.enabled,
        contentHash: chunk.content_hash,
        embedding: useFlexStorage
          ? null
          : chunk.embedding_text === null
            ? null
            : (sql`${chunk.embedding_text}::halfvec(2048)` as unknown as number[]),
        embeddingFlex: useFlexStorage
          ? (sql`${chunk.embedding_flex_text}::vector` as unknown as number[])
          : null,
        embeddingDimension: useFlexStorage
          ? dimension
          : chunk.embedding_text === null
            ? null
            : (dimension ?? 2048),
        indexStatus: chunk.index_status,
      });
    }
    const parseConfig =
      target.parseConfigJson &&
      typeof target.parseConfigJson === 'object' &&
      !Array.isArray(target.parseConfigJson)
        ? (target.parseConfigJson as Record<string, unknown>)
        : {};
    await tx
      .update(documents)
      .set({
        status: 'indexed',
        errorCode: null,
        errorMessage: null,
        chunkCount: countMainChunks(snapshot),
        parseConfigJson: parseConfig,
      })
      .where(and(eq(documents.id, input.documentId), eq(documents.userId, input.userId)));
    const [nextRow] = await tx
      .select({ maxVersion: sql<number>`coalesce(max(${indexVersions.versionNo}), 0)::int` })
      .from(indexVersions)
      .where(
        and(eq(indexVersions.userId, input.userId), eq(indexVersions.documentId, input.documentId)),
      );
    const nextVersionNo = Number(nextRow?.maxVersion ?? 0) + 1;
    const [created] = await tx
      .insert(indexVersions)
      .values({
        userId: input.userId,
        documentId: input.documentId,
        kbId: target.kbId,
        versionNo: nextVersionNo,
        restoredFromVersion: target.versionNo,
        chunkCount: snapshot.length,
        parseConfigJson: parseConfig,
        chunksJson: snapshot,
      })
      .returning();
    if (!created) {
      throw new Error('Index version restore insert returned no row');
    }
    return {
      restored_from_version: target.versionNo,
      version: indexVersionDto(created),
    };
  });
  getLogger().info({
    event: 'document.index_version_restored',
    msg: 'document index restored to historical version',
    request_id: input.requestId,
    actor_user_id: input.userId,
    document_id: input.documentId,
    restored_from_version: result.restored_from_version,
    version_no: result.version.version_no,
    chunk_count: result.version.chunk_count,
  });
  return result;
}
