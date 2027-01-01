import { z } from 'zod';
import { AppError } from '@/lib/errors/app_error';
import { MAX_KB_DESCRIPTION_LENGTH, MAX_KB_NAME_LENGTH } from '@/lib/shared/kb_limits';

/** Knowledge base lifecycle values stored in `knowledge_bases.status`. */
export type KnowledgeBaseStatus = 'active' | 'deleting' | 'deleted';

/** Public knowledge base representation returned by `/api/v1/knowledge-bases`. */
export interface KnowledgeBaseDto {
  id: string;
  name: string;
  description: string;
  embedding_model_id: string | null;
  status: KnowledgeBaseStatus;
  deleted_at: string | null;
  document_count: number;
  chunk_count: number;
  training_document_count: number;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

/** Folder representation returned by collection endpoints. */
export interface CollectionDto {
  id: string;
  kb_id: string;
  parent_id: string | null;
  name: string;
  created_at: string;
  updated_at: string;
}

/** Standard offset pagination metadata. */
export interface PaginationDto {
  page: number;
  page_size: number;
  total: number;
  has_more: boolean;
}

export type KnowledgeBaseSortKey =
  'updated_desc' | 'updated_asc' | 'created_desc' | 'created_asc' | 'name_asc' | 'name_desc';

export const KNOWLEDGE_BASE_SORT_VALUES: readonly KnowledgeBaseSortKey[] = [
  'updated_desc',
  'updated_asc',
  'created_desc',
  'created_asc',
  'name_asc',
  'name_desc',
];

export interface KnowledgeBaseListQuery {
  page: number;
  page_size: number;
  q: string | null;
  sort: KnowledgeBaseSortKey;
}

export interface CreateKnowledgeBaseInput {
  name: string;
  description: string | null;
  embedding_model_id: string;
  settings: Record<string, unknown>;
}

export interface UpdateKnowledgeBasePatch {
  name?: string;
  description?: string | null;
  embedding_model_id?: string;
  settings?: Record<string, unknown>;
}

export interface CreateCollectionInput {
  name: string;
  parent_id: string | null;
}

export interface UpdateCollectionPatch {
  name?: string;
  parent_id?: string | null;
}

export { MAX_KB_DESCRIPTION_LENGTH, MAX_KB_NAME_LENGTH } from '@/lib/shared/kb_limits';
export const MAX_COLLECTION_NAME_LENGTH = 120;
export const MAX_SETTINGS_BYTES = 16_384;
export const MAX_QUERY_LENGTH = 80;

const uuidSchema = z.string().uuid('ID 必须为合法的 UUID');

const nullableTrimmedString = (max: number, message: string) =>
  z
    .union([z.string(), z.null()])
    .transform((value) => {
      if (value === null) {
        return null;
      }
      const trimmed = value.trim();
      return trimmed.length === 0 ? null : trimmed;
    })
    .refine((value) => value === null || value.length <= max, { message });

const settingsSchema = z.record(z.string(), z.unknown()).refine((value) => {
  try {
    return Buffer.byteLength(JSON.stringify(value), 'utf8') <= MAX_SETTINGS_BYTES;
  } catch {
    return false;
  }
}, `settings 必须为不超过 ${MAX_SETTINGS_BYTES} 字节的 JSON 对象`);

const kbNameSchema = z
  .string()
  .trim()
  .min(1, '知识库名称不能为空')
  .max(MAX_KB_NAME_LENGTH, `知识库名称不能超过 ${MAX_KB_NAME_LENGTH} 个字符`);

const kbDescriptionSchema = nullableTrimmedString(
  MAX_KB_DESCRIPTION_LENGTH,
  `知识库描述不能超过 ${MAX_KB_DESCRIPTION_LENGTH} 个字符`,
);

const embeddingModelIdSchema = uuidSchema.transform((value) => value.toLowerCase());

const createKnowledgeBaseSchema = z
  .object({
    name: kbNameSchema,
    description: kbDescriptionSchema.optional(),
    embedding_model_id: embeddingModelIdSchema,
    settings: settingsSchema.optional(),
  })
  .strict();

const updateKnowledgeBaseSchema = z
  .object({
    name: kbNameSchema.optional(),
    description: kbDescriptionSchema.optional(),
    embedding_model_id: embeddingModelIdSchema.optional(),
    settings: settingsSchema.optional(),
  })
  .strict();

const createCollectionSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, '文件夹名称不能为空')
      .max(MAX_COLLECTION_NAME_LENGTH, `文件夹名称不能超过 ${MAX_COLLECTION_NAME_LENGTH} 个字符`),
    parent_id: z
      .union([uuidSchema, z.null()])
      .transform((value) => (value === null ? null : value.toLowerCase()))
      .optional(),
  })
  .strict();

const updateCollectionSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, '文件夹名称不能为空')
      .max(MAX_COLLECTION_NAME_LENGTH, `文件夹名称不能超过 ${MAX_COLLECTION_NAME_LENGTH} 个字符`)
      .optional(),
    parent_id: z
      .union([uuidSchema, z.null()])
      .transform((value) => (value === null ? null : value.toLowerCase()))
      .optional(),
  })
  .strict();

const integerQuerySchema = (field: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, `${field} 必须为正整数`)
    .transform((value) => Number(value))
    .refine((value) => Number.isSafeInteger(value) && value >= min && value <= max, {
      message: `${field} 必须在 ${min} 到 ${max} 之间`,
    });

function validationError(issues: { field: string; message: string }[]): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message: '请求参数校验失败',
    status: 400,
    details: { issues },
  });
}

function mapZodIssues(error: z.ZodError): { field: string; message: string }[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.'),
    message: issue.message,
  }));
}

/** Validates and normalizes a path ID parameter, rejecting malformed UUIDs with 400. */
export function parseResourceId(raw: string | undefined, field = 'id'): string {
  const result = uuidSchema.safeParse(raw);
  if (!result.success) {
    throw validationError([{ field, message: 'ID 必须为合法的 UUID' }]);
  }
  return result.data.toLowerCase();
}

/** Parses knowledge base list pagination and optional name search keywords. */
export function parseKnowledgeBaseListQuery(url: URL): KnowledgeBaseListQuery {
  const params = url.searchParams;
  const pageRaw = params.get('page');
  const pageSizeRaw = params.get('page_size');
  const pageResult = integerQuerySchema('page', 1, 1_000_000).safeParse(pageRaw ?? '1');
  if (!pageResult.success) {
    throw validationError(mapZodIssues(pageResult.error));
  }
  const pageSizeResult = integerQuerySchema('page_size', 1, 100).safeParse(pageSizeRaw ?? '20');
  if (!pageSizeResult.success) {
    throw validationError(mapZodIssues(pageSizeResult.error));
  }
  const qRaw = params.get('q');
  if (qRaw !== null && Array.from(qRaw.trim()).length > MAX_QUERY_LENGTH) {
    throw validationError([
      { field: 'q', message: `搜索关键词不能超过 ${MAX_QUERY_LENGTH} 个字符` },
    ]);
  }
  const q = qRaw?.trim() ?? '';
  const sortRaw = params.get('sort');
  let sort: KnowledgeBaseSortKey = 'updated_desc';
  if (sortRaw !== null && sortRaw.trim() !== '') {
    const candidate = sortRaw.trim();
    if (!KNOWLEDGE_BASE_SORT_VALUES.includes(candidate as KnowledgeBaseSortKey)) {
      throw validationError([
        { field: 'sort', message: `sort 仅支持 ${KNOWLEDGE_BASE_SORT_VALUES.join(' / ')}` },
      ]);
    }
    sort = candidate as KnowledgeBaseSortKey;
  }
  return {
    page: pageResult.data,
    page_size: pageSizeResult.data,
    q: q.length > 0 ? q : null,
    sort,
  };
}

/** Validates and normalizes a knowledge base creation body. */
export function parseCreateKnowledgeBase(raw: unknown): CreateKnowledgeBaseInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const result = createKnowledgeBaseSchema.safeParse(raw);
  if (!result.success) {
    throw validationError(mapZodIssues(result.error));
  }
  return {
    name: result.data.name,
    description: result.data.description ?? null,
    embedding_model_id: result.data.embedding_model_id,
    settings: result.data.settings ?? {},
  };
}

/** Validates a partial knowledge base update; unknown fields and empty patches are rejected. */
export function parseUpdateKnowledgeBasePatch(raw: unknown): UpdateKnowledgeBasePatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const result = updateKnowledgeBaseSchema.safeParse(raw);
  if (!result.success) {
    throw validationError(mapZodIssues(result.error));
  }
  const patch = result.data as UpdateKnowledgeBasePatch;
  if (Object.keys(patch).length === 0) {
    throw validationError([{ field: '', message: '至少需要修改一个字段' }]);
  }
  return patch;
}

/** Validates a folder creation body; omitted parent_id means a root folder. */
export function parseCreateCollection(raw: unknown): CreateCollectionInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const result = createCollectionSchema.safeParse(raw);
  if (!result.success) {
    throw validationError(mapZodIssues(result.error));
  }
  return {
    name: result.data.name,
    parent_id: result.data.parent_id ?? null,
  };
}

/** Validates a folder rename/move patch; empty patches and unknown fields are rejected. */
export function parseUpdateCollectionPatch(raw: unknown): UpdateCollectionPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const result = updateCollectionSchema.safeParse(raw);
  if (!result.success) {
    throw validationError(mapZodIssues(result.error));
  }
  const patch = result.data as UpdateCollectionPatch;
  if (Object.keys(patch).length === 0) {
    throw validationError([{ field: '', message: '至少需要修改一个字段' }]);
  }
  return patch;
}

/** Escapes LIKE wildcard characters so user search text is matched literally. */
export function escapeLikePattern(value: string): string {
  return value.replace(/[!%_]/g, (char) => `!${char}`);
}

/** Builds a parameterized LIKE contains pattern using `!` as the escape character. */
export function buildLikeContainsPattern(value: string): string {
  return `%${escapeLikePattern(value)}%`;
}
