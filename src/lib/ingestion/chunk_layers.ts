/**
 * 主数据分块与补充索引（metadata.auto_index_kind=question|summary）的分层判定。
 *
 * 判定口径必须与检索侧 `src/lib/retrieval/service.ts` 的补充索引过滤保持一致：
 * kind 属于 question/summary 且 `auto_index_source_chunk` 为纯数字来源分块序号。
 * 这里保持纯函数，供后端查询、导出、前端解析与单元测试共用。
 */

export type ChunkMetadataRecord = Record<string, unknown>;

function asMetadataRecord(metadata: unknown): ChunkMetadataRecord | null {
  if (typeof metadata === 'string') {
    try {
      const parsed: unknown = JSON.parse(metadata);
      return asMetadataRecord(parsed);
    } catch {
      return null;
    }
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  return metadata as ChunkMetadataRecord;
}

export function isSupplementalIndexMetadata(metadata: unknown): boolean {
  const record = asMetadataRecord(metadata);
  if (!record) return false;
  const kind = record.auto_index_kind;
  if (kind !== 'question' && kind !== 'summary') return false;
  const source = record.auto_index_source_chunk;
  if (typeof source === 'number') return Number.isInteger(source) && source >= 0;
  if (typeof source === 'string') return /^[0-9]+$/.test(source);
  return false;
}

export function supplementalIndexSourceChunk(metadata: unknown): number | null {
  if (!isSupplementalIndexMetadata(metadata)) return null;
  const record = asMetadataRecord(metadata);
  if (!record) return null;
  const source = record.auto_index_source_chunk;
  if (typeof source === 'number') return source;
  if (typeof source === 'string') return Number.parseInt(source, 10);
  return null;
}

export function supplementalIndexKindLabel(metadata: unknown): string | null {
  if (!isSupplementalIndexMetadata(metadata)) return null;
  const record = asMetadataRecord(metadata);
  const kind = record?.auto_index_kind;
  if (kind === 'question') return '潜在问题';
  if (kind === 'summary') return '摘要';
  return null;
}

export function partitionChunkRows<
  T extends { metadata?: unknown; metadataJson?: unknown; metadata_json?: unknown },
>(rows: T[]): { data: T[]; indexes: T[] } {
  const data: T[] = [];
  const indexes: T[] = [];
  for (const row of rows) {
    const metadata =
      row.metadata !== undefined
        ? row.metadata
        : row.metadataJson !== undefined
          ? row.metadataJson
          : row.metadata_json;
    if (isSupplementalIndexMetadata(metadata)) indexes.push(row);
    else data.push(row);
  }
  return { data, indexes };
}

export function countMainChunks<
  T extends { metadata?: unknown; metadataJson?: unknown; metadata_json?: unknown },
>(rows: T[]): number {
  return partitionChunkRows(rows).data.length;
}

/** 导出只包含已启用的主数据分块，补充索引不参与导出。 */
export function buildChunkExportRows(
  chunks: Array<{ text: string; enabled: boolean; metadata?: unknown }>,
  limit = Number.POSITIVE_INFINITY,
): string[][] {
  const rows: string[][] = [];
  for (const chunk of chunks) {
    if (rows.length >= limit) break;
    if (!chunk.enabled) continue;
    if (isSupplementalIndexMetadata(chunk.metadata)) continue;
    rows.push(['', chunk.text]);
  }
  return rows;
}
