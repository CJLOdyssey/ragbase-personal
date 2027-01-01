/**
 * 分块与索引（手工新增/编辑/删除）的共享约束常量：后端校验与前端弹窗共用同一口径。
 */
export const MAX_CHUNK_TEXT_LENGTH = 10_000;
/** FastGPT 口径：每组数据最多 5 个自定义索引。 */
export const MAX_CHUNK_INDEXES_PER_CHUNK = 5;
export const MAX_CHUNK_IMAGE_FILES = 5;
/**
 * 分块列表可翻页访问上限（对齐 FastGPT DataCard 超限口径）：
 * 超过上限时接口仍返回真实 total 与 truncated=true，页面提示已截断并用搜索缩小范围。
 */
export const MAX_CHUNK_LIST_SIZE = 2000;
export const CHUNK_INDEX_TYPES = ['custom', 'summary', 'question'] as const;
export type ChunkIndexType = (typeof CHUNK_INDEX_TYPES)[number];
