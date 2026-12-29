/**
 * 知识库级搜索配置解析（settings.search，前端按原型 camelCase 字段落库）。
 * 纯函数、无 server-only 依赖，路由与单测共用。
 */
export type KbSearchMode = 'local' | 'embedding' | 'mixed';

export interface KbSearchSettings {
  /** settings.search 是否存在（用于区分「已保存配置」与旧知识库默认）。 */
  present: boolean;
  searchMode: KbSearchMode;
  limit: number | null;
  similarity: number | null;
  /** null 表示未显式保存，回退服务端全局 RAG_RERANK_ENABLED。 */
  usingRerank: boolean | null;
  embeddingWeight: number | null;
  rerankCandidateNum: number | null;
  rerankWeight: number | null;
  usingQueryOptimize: boolean;
  queryOptimizeBg: string;
}

const DEFAULT_SETTINGS: KbSearchSettings = {
  present: false,
  searchMode: 'mixed',
  limit: null,
  similarity: null,
  usingRerank: null,
  embeddingWeight: null,
  rerankCandidateNum: null,
  rerankWeight: null,
  usingQueryOptimize: false,
  queryOptimizeBg: '',
};

function clampNumber(value: unknown, min: number, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(max, Math.max(min, value));
}

function readBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

/** 解析知识库 settings 中的 search 配置；非法或缺失字段回落默认。 */
export function parseKbSearchSettings(settings: unknown): KbSearchSettings {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return { ...DEFAULT_SETTINGS };
  }
  const raw = (settings as Record<string, unknown>).search;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_SETTINGS };
  }
  const record = raw as Record<string, unknown>;
  const modeRaw = record.searchMode ?? record.search_mode;
  const searchMode: KbSearchMode =
    modeRaw === 'local' || modeRaw === 'embedding' || modeRaw === 'mixed' ? modeRaw : 'mixed';
  const limit = clampNumber(record.limit, 1, 20);
  const similarity = clampNumber(record.similarity, 0, 1);
  const embeddingWeight = clampNumber(
    record.embeddingWeight ?? record.embedding_weight,
    0,
    1,
  );
  const rerankCandidate = clampNumber(
    record.rerankCandidateNum ?? record.rerank_candidate_num,
    1,
    100,
  );
  const rerankWeight = clampNumber(record.rerankWeight ?? record.rerank_weight, 0.1, 1);
  const bgRaw = record.queryOptimizeBg ?? record.query_optimize_bg;
  return {
    present: true,
    searchMode,
    limit: limit === null ? null : Math.max(1, Math.min(20, Math.round(limit))),
    similarity,
    usingRerank: readBoolean(record.usingReRank ?? record.using_rerank),
    embeddingWeight,
    rerankCandidateNum:
      rerankCandidate === null ? null : Math.max(1, Math.min(100, Math.round(rerankCandidate))),
    rerankWeight,
    usingQueryOptimize: readBoolean(record.usingQueryOptimize ?? record.using_query_optimize) === true,
    queryOptimizeBg: typeof bgRaw === 'string' ? bgRaw.trim().slice(0, 2000) : '',
  };
}

/** 把知识库配置的搜索方式映射到检索接口的 search_mode。 */
export function kbSearchModeToApiMode(mode: KbSearchMode): 'keyword' | 'vector' | 'hybrid' {
  if (mode === 'local') return 'keyword';
  if (mode === 'embedding') return 'vector';
  return 'hybrid';
}
