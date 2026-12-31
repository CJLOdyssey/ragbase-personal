import { z } from 'zod';
import { AppError } from '@/lib/errors/app_error';

export type SearchMode = 'keyword' | 'vector' | 'hybrid';

export const MAX_SEARCH_QUERY_LENGTH = 4000;
export const MAX_TOP_K = 20;
export const DEFAULT_PAGE = 1;
export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

export interface SearchDefaults {
  topK: number;
  threshold: number;
  /** 缺省检索方式；未提供时回落 hybrid。 */
  searchMode?: SearchMode;
}

export interface SearchRequestInput {
  query: string;
  top_k: number;
  threshold: number;
  search_mode: SearchMode;
  /** 本次搜索测试表单覆盖项（camelCase 请求字段归一后的值）。 */
  embedding_weight?: number;
  using_rerank?: boolean;
  rerank_model_id?: string | null;
  rerank_weight?: number;
  rerank_candidate_num?: number;
  limit?: number;
  using_extension_query?: boolean;
  extension_model_id?: string | null;
  extension_bg?: string;
}

/** Maps the FastGPT-aligned retrieval search mode onto the retrieval API mode. */
export function retrievalSearchModeToSearchMode(mode: 'local' | 'embedding' | 'mixed'): SearchMode {
  if (mode === 'local') return 'keyword';
  if (mode === 'embedding') return 'vector';
  return 'hybrid';
}

export interface RetrievalLogListQuery {
  page: number;
  page_size: number;
  /** 可选知识库过滤：仅返回 kb_ids 包含该知识库 ID 的检索日志。 */
  kb_id?: string | null;
}

interface ValidationIssue {
  field: string;
  message: string;
}

function validationError(issues: ValidationIssue[]): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message: '请求参数校验失败',
    status: 400,
    details: { issues },
  });
}

function mapZodIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.'),
    message: issue.message,
  }));
}

function roundThreshold(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

const searchRequestSchema = z
  .object({
    query: z
      .string()
      .trim()
      .min(1, '检索问题不能为空')
      .refine(
        (value) => Array.from(value).length <= MAX_SEARCH_QUERY_LENGTH,
        `检索问题不能超过 ${MAX_SEARCH_QUERY_LENGTH} 个字符`,
      ),
    top_k: z
      .number()
      .int('top_k 必须为整数')
      .min(1, 'top_k 必须在 1 到 20 之间')
      .max(MAX_TOP_K, 'top_k 必须在 1 到 20 之间')
      .optional(),
    threshold: z
      .number()
      .finite('threshold 必须为有限数字')
      .min(0, 'threshold 必须在 0 到 1 之间')
      .max(1, 'threshold 必须在 0 到 1 之间')
      .optional(),
    search_mode: z.enum(['keyword', 'vector', 'hybrid']).optional(),
    searchMode: z.enum(['local', 'embedding', 'mixed']).optional(),
    embeddingWeight: z
      .number()
      .finite('embeddingWeight 必须为有限数字')
      .min(0.1, 'embeddingWeight 必须在 0.1 到 0.9 之间')
      .max(0.9, 'embeddingWeight 必须在 0.1 到 0.9 之间')
      .optional(),
    usingReRank: z.boolean().optional(),
    rerankModelId: z
      .union([z.string().uuid('rerankModelId 必须为有效 UUID'), z.null()])
      .transform((value) => (value === null ? null : value.toLowerCase()))
      .optional(),
    rerankWeight: z
      .number()
      .finite('rerankWeight 必须为有限数字')
      .min(0.1, 'rerankWeight 必须在 0.1 到 1 之间')
      .max(1, 'rerankWeight 必须在 0.1 到 1 之间')
      .optional(),
    rerankCandidateNum: z
      .number()
      .int('rerankCandidateNum 必须为整数')
      .min(10, 'rerankCandidateNum 必须在 10 到 100 之间')
      .max(100, 'rerankCandidateNum 必须在 10 到 100 之间')
      .optional(),
    similarity: z
      .number()
      .finite('similarity 必须为有限数字')
      .min(0, 'similarity 必须在 0 到 1 之间')
      .max(1, 'similarity 必须在 0 到 1 之间')
      .optional(),
    limit: z
      .number()
      .int('limit 必须为整数')
      .min(100, 'limit 必须在 100 到 20000 之间')
      .max(20000, 'limit 必须在 100 到 20000 之间')
      .optional(),
    usingExtensionQuery: z.boolean().optional(),
    extensionModelId: z
      .union([z.string().uuid('extensionModelId 必须为有效 UUID'), z.null()])
      .transform((value) => (value === null ? null : value.toLowerCase()))
      .optional(),
    extensionBg: z
      .string()
      .max(2000, 'extensionBg 最多 2000 个字符')
      .transform((value) => value.trim())
      .optional(),
  })
  .strict();

/** Parses the strict knowledge-base search body and applies configured defaults. */
export function parseSearchRequest(raw: unknown, defaults: SearchDefaults): SearchRequestInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const result = searchRequestSchema.safeParse(raw);
  if (!result.success) {
    throw validationError(mapZodIssues(result.error));
  }
  const data = result.data;
  const threshold = data.similarity ?? data.threshold ?? defaults.threshold;
  const searchMode =
    (data.searchMode ? retrievalSearchModeToSearchMode(data.searchMode) : undefined) ??
    data.search_mode ??
    defaults.searchMode ??
    'hybrid';
  return {
    query: data.query,
    top_k: data.top_k ?? defaults.topK,
    threshold: roundThreshold(threshold),
    search_mode: searchMode,
    ...(data.embeddingWeight !== undefined ? { embedding_weight: data.embeddingWeight } : {}),
    ...(data.usingReRank !== undefined ? { using_rerank: data.usingReRank } : {}),
    ...(data.rerankModelId !== undefined ? { rerank_model_id: data.rerankModelId } : {}),
    ...(data.rerankWeight !== undefined ? { rerank_weight: data.rerankWeight } : {}),
    ...(data.rerankCandidateNum !== undefined
      ? { rerank_candidate_num: data.rerankCandidateNum }
      : {}),
    ...(data.limit !== undefined ? { limit: data.limit } : {}),
    ...(data.usingExtensionQuery !== undefined
      ? { using_extension_query: data.usingExtensionQuery }
      : {}),
    ...(data.extensionModelId !== undefined ? { extension_model_id: data.extensionModelId } : {}),
    ...(data.extensionBg !== undefined ? { extension_bg: data.extensionBg } : {}),
  };
}

function parsePositiveIntegerParam(
  raw: string | null,
  field: 'page' | 'page_size',
  fallback: number,
  max: number,
): number {
  if (raw === null) {
    return fallback;
  }
  if (!/^[1-9]\d*$/.test(raw)) {
    throw validationError([{ field, message: `${field} 必须为正整数` }]);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value > max) {
    throw validationError([{ field, message: `${field} 超过允许范围` }]);
  }
  return value;
}

/** Parses retrieval-log pagination (default 20, maximum 100). */
export function parseRetrievalLogListQuery(url: URL): RetrievalLogListQuery {
  const params = url.searchParams;
  const page = parsePositiveIntegerParam(params.get('page'), 'page', DEFAULT_PAGE, 1_000_000);
  const pageSize = parsePositiveIntegerParam(
    params.get('page_size'),
    'page_size',
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
  );
  const kbIdRaw = params.get('kb_id');
  let kbId: string | null = null;
  if (kbIdRaw !== null && kbIdRaw.trim() !== '') {
    const parsed = z.string().uuid('kb_id 必须为有效 UUID').safeParse(kbIdRaw.trim());
    if (!parsed.success) {
      throw new AppError({
        code: 'VALIDATION_FAILED',
        message: '请求参数校验失败',
        status: 400,
        details: { issues: [{ field: 'kb_id', message: 'kb_id 必须为有效 UUID' }] },
      });
    }
    kbId = parsed.data;
  }
  return { page, page_size: pageSize, kb_id: kbId };
}

export { roundThreshold };
