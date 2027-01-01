import { MAX_CHUNK_LIST_SIZE } from '@/lib/shared/chunk_limits';
import { parseChunkPage } from './kb_detail';
import type { ChunkPage } from './kb_detail';

/** 资料详情分块列表：在公共 ChunkPage 基础上补充超限截断口径（FastGPT DataCard）。 */
export interface ChunkListPage extends ChunkPage {
  /** 当前筛选条件下的真实主数据总数（超过上限时仍为真实值）。 */
  total: number;
  /** 服务端标记 total 超过 MAX_CHUNK_LIST_SIZE（仅前 MAX_CHUNK_LIST_SIZE 条可翻页访问）。 */
  truncated: boolean;
}

/**
 * 解析分块列表响应：除 items/indexes/index_total/pagination 外，
 * 读取顶层 total 与 truncated；旧响应缺少字段时回落到分页 total / false。
 */
export function parseChunkListPage(payload: unknown): ChunkListPage {
  const page = parseChunkPage(payload);
  const record = payload as { total?: unknown; truncated?: unknown };
  const total =
    typeof record.total === 'number' && Number.isFinite(record.total)
      ? Math.max(0, Math.floor(record.total))
      : page.pagination.total;
  return {
    ...page,
    total,
    truncated: record.truncated === true,
  };
}

/**
 * 计算分块列表最大页码：超过 MAX_CHUNK_LIST_SIZE 的部分不可翻页访问，
 * 因此按 min(total, MAX_CHUNK_LIST_SIZE) 计算，最少 1 页。
 */
export function chunkListMaxPage(total: number, pageSize: number): number {
  if (!Number.isFinite(total) || !Number.isFinite(pageSize) || pageSize <= 0) return 1;
  const visible = Math.min(Math.max(0, Math.floor(total)), MAX_CHUNK_LIST_SIZE);
  const size = Math.floor(pageSize);
  if (size <= 0) return 1;
  return Math.max(1, Math.ceil(visible / size));
}
