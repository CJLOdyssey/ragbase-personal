/**
 * 分块与索引（手工新增/编辑/删除）的共享约束常量：后端校验与前端弹窗共用同一口径。
 */
export const MAX_CHUNK_TEXT_LENGTH = 10_000;
/** FastGPT 口径：每组数据最多 5 个自定义索引。 */
export const MAX_CHUNK_INDEXES_PER_CHUNK = 5;
export const MAX_CHUNK_IMAGE_FILES = 5;
export const CHUNK_INDEX_TYPES = ['custom', 'summary', 'question'] as const;
export type ChunkIndexType = (typeof CHUNK_INDEX_TYPES)[number];
