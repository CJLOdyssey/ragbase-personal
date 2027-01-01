import 'server-only';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { retrievalLogs } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import type { PaginationDto } from '@/lib/knowledge/validation';
import type { RetrievalSourceSummary } from './service';
import type { RetrievalLogListQuery, SearchMode } from './validation';

export interface RetrievalLogDto {
  id: string;
  query: string;
  rewritten_query: string | null;
  kb_ids: string[];
  search_mode: SearchMode;
  top_k: number;
  threshold: number | null;
  hit_count: number;
  min_score: number | null;
  max_score: number | null;
  latency_ms: number;
  rerank_enabled: boolean;
  sources: RetrievalSourceSummary[];
  created_at: string;
}

export interface RetrievalLogListResult {
  items: RetrievalLogDto[];
  pagination: PaginationDto;
}

function parseNumberOrNull(value: string | null): number | null {
  return value === null ? null : Number(value);
}

function normalizeSources(value: unknown): RetrievalSourceSummary[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => ({
      kb_id: String(item.kb_id ?? ''),
      document_id: String(item.document_id ?? ''),
      chunk_id: String(item.chunk_id ?? ''),
      document_name: String(item.document_name ?? ''),
      chunk_index: Number(item.chunk_index ?? 0),
      metadata:
        item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)
          ? (item.metadata as Record<string, unknown>)
          : {},
      similarity: Number(item.similarity ?? 0),
      quality_score:
        typeof item.quality_score === 'number' && Number.isFinite(item.quality_score)
          ? item.quality_score
          : Number(item.similarity ?? 0),
      matched_via:
        item.matched_via === 'auto_index_question' ||
        item.matched_via === 'auto_index_summary' ||
        item.matched_via === 'auto_index_custom'
          ? item.matched_via
          : 'chunk',
      document_deleted: Boolean(item.document_deleted),
    }));
}

/** Lists retrieval audit rows for one user only, newest first, with pagination. */
export async function listRetrievalLogs(
  userId: string,
  query: RetrievalLogListQuery,
): Promise<RetrievalLogListResult> {
  const db = getDb();
  // 测试历史只返回独立搜索测试日志；对话问答的检索日志带 session_id，不在此接口暴露。
  const conditions = [eq(retrievalLogs.userId, userId), isNull(retrievalLogs.sessionId)];
  if (query.kb_id) {
    conditions.push(sql`${retrievalLogs.kbIds} @> ARRAY[${query.kb_id}::uuid]`);
  }
  const where = and(...conditions);
  const [countRow] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(retrievalLogs)
    .where(where);
  const total = Number(countRow?.total ?? 0);

  const rows = await db
    .select()
    .from(retrievalLogs)
    .where(where)
    .orderBy(desc(retrievalLogs.createdAt), desc(retrievalLogs.id))
    .limit(query.page_size)
    .offset((query.page - 1) * query.page_size);

  const items: RetrievalLogDto[] = rows.map((row) => ({
    id: row.id,
    query: row.query,
    rewritten_query: row.rewrittenQuery ?? null,
    kb_ids: Array.isArray(row.kbIds) ? row.kbIds : [],
    search_mode: row.searchMode as SearchMode,
    top_k: row.topK,
    threshold: parseNumberOrNull(row.threshold),
    hit_count: row.hitCount,
    min_score: parseNumberOrNull(row.minScore),
    max_score: parseNumberOrNull(row.maxScore),
    latency_ms: row.latencyMs,
    rerank_enabled: row.rerankEnabled,
    sources: normalizeSources(row.sourcesJson),
    created_at: row.createdAt.toISOString(),
  }));

  return {
    items,
    pagination: {
      page: query.page,
      page_size: query.page_size,
      total,
      has_more: query.page * query.page_size < total,
    },
  };
}

export interface RetrievalLogDeleteResult {
  id: string;
  deleted: true;
}

/**
 * Permanently deletes one standalone search-test history row owned by the user.
 * Conversation retrieval logs (session_id IS NOT NULL) are never deletable here.
 */
export async function deleteRetrievalLog(
  userId: string,
  logId: string,
): Promise<RetrievalLogDeleteResult> {
  const [row] = await getDb()
    .delete(retrievalLogs)
    .where(
      and(
        eq(retrievalLogs.id, logId),
        eq(retrievalLogs.userId, userId),
        isNull(retrievalLogs.sessionId),
      ),
    )
    .returning({ id: retrievalLogs.id });
  if (!row) {
    throw new AppError({
      code: 'RETRIEVAL_LOG_NOT_FOUND',
      message: '测试历史不存在或已被删除',
      status: 404,
    });
  }
  return { id: row.id, deleted: true };
}
