import { z } from 'zod';
import { AppError } from '@/lib/errors/app_error';
import {
  CHUNK_INDEX_TYPES,
  MAX_CHUNK_INDEXES_PER_CHUNK,
  MAX_CHUNK_TEXT_LENGTH as SHARED_MAX_CHUNK_TEXT_LENGTH,
  type ChunkIndexType,
} from '@/lib/shared/chunk_limits';
import { SUPPORTED_DOCUMENT_FORMATS, type DocumentFormat } from './file_validation';
import {
  MAX_CHUNK_TRIGGER_SIZE,
  MIN_CHUNK_TRIGGER_SIZE,
  normalizeImportParams,
  resolveEffectiveChunkParams,
  type ImportParams,
} from '@/lib/shared/import_params';
import { MAX_IMPORT_URLS, normalizeHttpUrl } from './url_policy';
import type { DuplicateReason } from './duplicates';

export type DocumentStatus = 'pending' | 'processing' | 'indexed' | 'failed';
export type ImportJobStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled';
export type ImportJobStage = 'upload' | 'parse' | 'clean' | 'chunk' | 'embed' | 'index';
export type DuplicatePolicy = 'reject' | 'skip' | 'overwrite' | 'keep';
export type BatchAction = 'delete' | 'move';

/** Public document representation returned by document endpoints. */
export interface DocumentDto {
  id: string;
  kb_id: string;
  collection_id: string | null;
  name: string;
  doc_type: 'document' | 'website' | 'image' | 'virtual';
  format: DocumentFormat;
  mime_type: string | null;
  size_bytes: number;
  source: 'upload' | 'url' | 'custom_text';
  source_ref: string | null;
  tags: string[];
  status: DocumentStatus;
  error_code: string | null;
  error_message: string | null;
  chunk_count: number;
  is_disabled: boolean;
  parse_config: Record<string, unknown>;
  raw_text_length: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** Public document detail adds the saved custom text for reindex preview. */
export interface DocumentDetailDto extends DocumentDto {
  raw_text: string | null;
}

/** Public import job representation returned after creating upload jobs. */
export interface ImportJobDto {
  id: string;
  kb_id: string;
  document_id: string | null;
  source_type: 'upload' | 'url' | 'custom_text' | 'reindex';
  status: ImportJobStatus;
  stage: ImportJobStage;
  progress: number;
  retry_count: number;
  error_code: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
}

export type ChunkIndexStatus = 'pending' | 'indexed' | 'stale' | 'failed';

/** Public chunk representation returned by chunk endpoints. */
export interface ChunkDto {
  id: string;
  document_id: string;
  chunk_index: number;
  text: string;
  token_count: number | null;
  enabled: boolean;
  tags: string[];
  metadata: Record<string, unknown>;
  index_status: ChunkIndexStatus;
}

export interface ChunkListQuery {
  page: number;
  page_size: number;
  q: string | null;
  focus_chunk_id: string | null;
}

export interface UpdateChunkPatch {
  text?: string;
  enabled?: boolean;
  tags?: string[];
}

export interface ChunkIndexDraft {
  type: ChunkIndexType;
  text: string;
}

export interface CreateChunkInput {
  text: string;
  indexes: ChunkIndexDraft[];
}

export interface CreateChunkIndexInput {
  type: ChunkIndexType;
  text: string;
}

export interface UpdateChunkIndexInput {
  text: string;
}

export interface ReindexDocumentInput {
  chunk_size: number;
  chunk_overlap: number;
  /** 归一化后的完整导入参数（重训回填与重建共用同一口径）。 */
  params: ImportParams;
}

export interface ImportUrlInput {
  urls: string[];
  /** 可选 CSS 选择器：抓取后只取该元素内部的正文（F26）。 */
  selector?: string;
  /** 归一化后的导入参数（参考实现 对齐）。 */
  params: ImportParams;
  duplicatePolicy: DuplicatePolicy;
}

export interface DocumentSkippedDto {
  file_index: number;
  name: string;
  reasons: DuplicateReason[];
  existing_document_ids: string[];
  existing_names: string[];
}

export type DocumentSortKey =
  'updated_desc' | 'updated_asc' | 'created_desc' | 'created_asc' | 'name_asc' | 'name_desc';

export const DOCUMENT_SORT_VALUES: readonly DocumentSortKey[] = [
  'updated_desc',
  'updated_asc',
  'created_desc',
  'created_asc',
  'name_asc',
  'name_desc',
];

export interface DocumentListQuery {
  page: number;
  page_size: number;
  q: string | null;
  kb_id?: string;
  collection_id?: string;
  status: DocumentStatus | null;
  /** When true, selects indexed documents with no chunks (image archive only). */
  no_index: boolean;
  format: DocumentFormat | null;
  updated_after: Date | null;
  sort?: DocumentSortKey;
}

export interface UpdateDocumentPatch {
  name?: string;
  collection_id?: string | null;
  tags?: string[];
  is_disabled?: boolean;
}

export interface BatchDocumentInput {
  ids: string[];
  action: BatchAction;
  collection_id?: string | null;
}

export interface ParsedUploadForm {
  files: File[];
  collection_id?: string | null;
  chunk_size: number;
  chunk_overlap: number;
  params: ImportParams;
  duplicate_policy: DuplicatePolicy;
}

export const MAX_DOCUMENT_NAME_LENGTH = 255;
export const MAX_DOCUMENT_TAGS = 20;
export const MAX_TAG_LENGTH = 50;
export const MAX_BATCH_IDS = 100;
export const MAX_QUERY_LENGTH = 80;
export const MIN_CHUNK_SIZE = 200;
export const MAX_CHUNK_SIZE = 4000;
export const MAX_CHUNK_OVERLAP = 400;
export const MAX_IDEMPOTENCY_KEY_LENGTH = 128;
export const MAX_CHUNK_TEXT_LENGTH = SHARED_MAX_CHUNK_TEXT_LENGTH;

const ALLOWED_UPLOAD_FIELDS = new Set([
  'files',
  'collection_id',
  'chunk_size',
  'chunk_overlap',
  'duplicate_policy',
  'training_type',
  'chunk_setting_mode',
  'chunk_trigger_type',
  'chunk_trigger_min_size',
  'index_prefix_title',
  'auto_indexes',
  'image_index',
  'chunk_split_mode',
  'chunk_splitter',
  'pre_clean_space',
  'pre_remove_url',
  'pre_trim_empty',
  'custom_pdf_parse',
]);

const importParamFields = {
  chunk_size: z
    .number()
    .int('分块大小必须为整数')
    .min(MIN_CHUNK_SIZE, `分块大小不能小于 ${MIN_CHUNK_SIZE}`)
    .max(MAX_CHUNK_SIZE, `分块大小不能超过 ${MAX_CHUNK_SIZE}`)
    .optional(),
  chunk_overlap: z
    .number()
    .int('分块重叠必须为整数')
    .min(0, '分块重叠不能小于 0')
    .max(MAX_CHUNK_OVERLAP, `分块重叠不能超过 ${MAX_CHUNK_OVERLAP}`)
    .optional(),
  training_type: z.enum(['chunk', 'qa']).optional(),
  chunk_setting_mode: z.enum(['auto', 'custom']).optional(),
  chunk_trigger_type: z.enum(['minSize', 'forceChunk']).optional(),
  chunk_trigger_min_size: z
    .number()
    .int('分块条件阈值必须为整数')
    .min(MIN_CHUNK_TRIGGER_SIZE, `分块条件阈值不能小于 ${MIN_CHUNK_TRIGGER_SIZE}`)
    .max(MAX_CHUNK_TRIGGER_SIZE, `分块条件阈值不能超过 ${MAX_CHUNK_TRIGGER_SIZE}`)
    .optional(),
  index_prefix_title: z.boolean().optional(),
  auto_indexes: z.boolean().optional(),
  image_index: z.boolean().optional(),
  chunk_split_mode: z.enum(['auto', 'paragraph', 'size', 'char', 'sentence', 'heading']).optional(),
  chunk_splitter: z.string().trim().min(1, '分隔符不能为空').max(100, '分隔符过长').optional(),
  pre_clean_space: z.boolean().optional(),
  pre_remove_url: z.boolean().optional(),
  pre_trim_empty: z.boolean().optional(),
  custom_pdf_parse: z.boolean().optional(),
} as const;

const uuidSchema = z.string().uuid('ID 必须为合法的 UUID');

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

function parseWithSchema<T>(schema: z.ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (!result.success) {
    throw validationError(mapZodIssues(result.error));
  }
  return result.data;
}

const integerQuerySchema = (field: string, min: number, max: number) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, `${field} 必须为正整数`)
    .transform((value) => Number(value))
    .refine((value) => Number.isSafeInteger(value) && value >= min && value <= max, {
      message: `${field} 必须在 ${min} 到 ${max} 之间`,
    });

/** Validates and normalizes a path ID parameter, rejecting malformed UUIDs with 400. */
export function parseResourceId(raw: string | undefined, field = 'id'): string {
  const result = uuidSchema.safeParse(raw);
  if (!result.success) {
    throw validationError([{ field, message: 'ID 必须为合法的 UUID' }]);
  }
  return result.data.toLowerCase();
}

function parseOptionalUuidQuery(params: URLSearchParams, field: string): string | undefined {
  const raw = params.get(field);
  if (raw === null || raw.trim() === '') {
    return undefined;
  }
  const parsed = uuidSchema.safeParse(raw.trim());
  if (!parsed.success) {
    throw validationError([{ field, message: '必须为合法的 UUID' }]);
  }
  return parsed.data.toLowerCase();
}

/** Parses document list filters, pagination and optional keyword search. */
export function parseDocumentListQuery(
  url: URL,
  options: { fixedKbId?: string } = {},
): DocumentListQuery {
  const params = url.searchParams;
  const pageResult = integerQuerySchema('page', 1, 1_000_000).safeParse(params.get('page') ?? '1');
  if (!pageResult.success) {
    throw validationError(mapZodIssues(pageResult.error));
  }
  const pageSizeResult = integerQuerySchema('page_size', 1, 100).safeParse(
    params.get('page_size') ?? '20',
  );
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
  const statusRaw = params.get('status');
  const statusToken = statusRaw?.trim() ?? '';
  const noIndex = statusToken === 'none';
  const statusResult =
    statusToken === '' || noIndex
      ? null
      : parseWithSchema(z.enum(['pending', 'processing', 'indexed', 'failed']), statusToken);
  const formatRaw = params.get('format');
  let format: DocumentFormat | null = null;
  if (formatRaw !== null && formatRaw.trim() !== '') {
    const normalized = formatRaw.trim().toLowerCase();
    if (!SUPPORTED_DOCUMENT_FORMATS.includes(normalized as DocumentFormat)) {
      throw validationError([{ field: 'format', message: '不支持的文件格式过滤条件' }]);
    }
    format = normalized as DocumentFormat;
  }
  const updatedAfterRaw = params.get('updated_after');
  let updatedAfter: Date | null = null;
  if (updatedAfterRaw !== null && updatedAfterRaw.trim() !== '') {
    const parsed = new Date(updatedAfterRaw.trim());
    if (Number.isNaN(parsed.getTime())) {
      throw validationError([{ field: 'updated_after', message: 'updated_after 不是有效的时间' }]);
    }
    updatedAfter = parsed;
  }
  const sortRaw = params.get('sort');
  let sort: DocumentSortKey = 'updated_desc';
  if (sortRaw !== null && sortRaw.trim() !== '') {
    const candidate = sortRaw.trim();
    if (!DOCUMENT_SORT_VALUES.includes(candidate as DocumentSortKey)) {
      throw validationError([
        { field: 'sort', message: `sort 仅支持 ${DOCUMENT_SORT_VALUES.join(' / ')}` },
      ]);
    }
    sort = candidate as DocumentSortKey;
  }
  return {
    page: pageResult.data,
    page_size: pageSizeResult.data,
    q: q.length > 0 ? q : null,
    kb_id: options.fixedKbId ?? parseOptionalUuidQuery(params, 'kb_id'),
    collection_id: parseOptionalUuidQuery(params, 'collection_id'),
    status: statusResult,
    no_index: noIndex,
    format,
    updated_after: updatedAfter,
    sort,
  };
}

const tagSchema = z
  .string()
  .trim()
  .min(1, '标签不能为空')
  .max(MAX_TAG_LENGTH, `标签不能超过 ${MAX_TAG_LENGTH} 个字符`);

const tagListSchema = z
  .array(tagSchema)
  .max(MAX_DOCUMENT_TAGS, `标签数量不能超过 ${MAX_DOCUMENT_TAGS} 个`)
  .transform((tags) => Array.from(new Set(tags)));

const documentNameSchema = z
  .string()
  .trim()
  .min(1, '资料名称不能为空')
  .max(MAX_DOCUMENT_NAME_LENGTH, `资料名称不能超过 ${MAX_DOCUMENT_NAME_LENGTH} 个字符`);

const nullableCollectionIdSchema = z
  .union([uuidSchema, z.null()])
  .transform((value) => (value === null ? null : value.toLowerCase()));

const updateDocumentSchema = z
  .object({
    name: documentNameSchema.optional(),
    collection_id: nullableCollectionIdSchema.optional(),
    tags: tagListSchema.optional(),
    is_disabled: z.boolean().optional(),
  })
  .strict();

/** Validates a PATCH body for one document; unknown fields are rejected. */
export function parseUpdateDocumentPatch(raw: unknown): UpdateDocumentPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const patch = parseWithSchema(updateDocumentSchema, raw);
  if (Object.keys(patch).length === 0) {
    throw validationError([{ field: '', message: '至少需要提供一个待更新字段' }]);
  }
  return patch;
}

const batchDocumentSchema = z
  .object({
    ids: z
      .array(uuidSchema.transform((value) => value.toLowerCase()))
      .min(1, '至少选择一条资料')
      .max(MAX_BATCH_IDS, `一次最多操作 ${MAX_BATCH_IDS} 条资料`)
      .refine((ids) => new Set(ids).size === ids.length, '资料 ID 不能重复'),
    action: z.enum(['delete', 'move']),
    collection_id: nullableCollectionIdSchema.optional(),
  })
  .strict();

/** Validates a batch document action, including action-specific required fields. */
export function parseBatchDocumentInput(raw: unknown): BatchDocumentInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const input = parseWithSchema(batchDocumentSchema, raw);
  if (input.action === 'move') {
    if (input.collection_id === undefined) {
      throw validationError([
        { field: 'collection_id', message: '移动操作必须提供 collection_id' },
      ]);
    }
  } else if (input.collection_id !== undefined) {
    throw validationError([{ field: 'action', message: '删除操作不能提供 collection_id' }]);
  }
  return input;
}

export interface BatchDocumentDownloadInput {
  ids: string[];
}

const batchDocumentDownloadSchema = z
  .object({
    ids: z
      .array(uuidSchema.transform((value) => value.toLowerCase()))
      .min(1, '至少选择一条资料')
      .max(MAX_BATCH_IDS, `一次最多下载 ${MAX_BATCH_IDS} 条资料`)
      .refine((ids) => new Set(ids).size === ids.length, '资料 ID 不能重复'),
  })
  .strict();

/** Validates the original-file archive ticket request body. */
export function parseBatchDocumentDownloadInput(raw: unknown): BatchDocumentDownloadInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  return parseWithSchema(batchDocumentDownloadSchema, raw);
}

/** Validates the one-time archive download ticket query parameter. */
export function parseDocumentArchiveTicketQuery(url: URL): string {
  const ticket = url.searchParams.get('ticket')?.trim() ?? '';
  if (ticket.length < 16 || ticket.length > 256 || !/^[A-Za-z0-9_-]+$/.test(ticket)) {
    throw validationError([{ field: 'ticket', message: '下载凭证无效' }]);
  }
  return ticket;
}

function parseSingleFormString(form: FormData, field: string): string | undefined {
  const values = form.getAll(field);
  if (values.length === 0) {
    return undefined;
  }
  if (values.length > 1 || typeof values[0] !== 'string') {
    throw validationError([{ field, message: `${field} 只能提供一个字符串值` }]);
  }
  return values[0];
}

/**
 * Parses and validates multipart upload fields. File bytes are validated later
 * by `validateUploadBuffer` so quota/file errors can be reported deterministically.
 */
export function parseUploadForm(
  form: FormData,
  config: {
    maxFilesPerImport: number;
    defaultChunkSize: number;
    defaultChunkOverlap: number;
  },
): ParsedUploadForm {
  for (const key of form.keys()) {
    if (!ALLOWED_UPLOAD_FIELDS.has(key)) {
      throw validationError([{ field: key, message: '包含未知的表单字段' }]);
    }
  }
  const entries = form.getAll('files');
  if (entries.length === 0) {
    throw validationError([{ field: 'files', message: '至少需要上传一个文件' }]);
  }
  if (entries.length > config.maxFilesPerImport) {
    throw new AppError({
      code: 'DOCUMENT_QUOTA_EXCEEDED',
      message: `单次最多导入 ${config.maxFilesPerImport} 个文件`,
      status: 409,
      details: {
        resource: 'files_per_import',
        limit: config.maxFilesPerImport,
        requested: entries.length,
      },
    });
  }
  const files: File[] = [];
  for (const entry of entries) {
    if (!(entry instanceof File)) {
      throw validationError([{ field: 'files', message: 'files 字段必须为文件' }]);
    }
    files.push(entry);
  }

  const collectionRaw = parseSingleFormString(form, 'collection_id');
  let collectionId: string | null | undefined;
  if (collectionRaw === undefined) {
    collectionId = undefined;
  } else if (collectionRaw.trim() === '') {
    collectionId = null;
  } else {
    const parsed = uuidSchema.safeParse(collectionRaw.trim());
    if (!parsed.success) {
      throw validationError([{ field: 'collection_id', message: '文件夹 ID 必须为合法的 UUID' }]);
    }
    collectionId = parsed.data.toLowerCase();
  }

  const parseOptionalNumberField = (
    field: string,
    min: number,
    max: number,
  ): number | undefined => {
    const raw = parseSingleFormString(form, field);
    if (raw === undefined) return undefined;
    const parsed = integerQuerySchema(field, min, max).safeParse(raw);
    if (!parsed.success) {
      throw validationError(mapZodIssues(parsed.error));
    }
    return parsed.data;
  };
  const parseOptionalBoolField = (field: string): boolean | undefined => {
    const raw = parseSingleFormString(form, field);
    if (raw === undefined) return undefined;
    if (raw === 'true' || raw === '1') return true;
    if (raw === 'false' || raw === '0') return false;
    throw validationError([{ field, message: `${field} 必须为 true 或 false` }]);
  };
  const parseOptionalEnumField = <T extends string>(
    field: string,
    values: readonly T[],
  ): T | undefined => {
    const raw = parseSingleFormString(form, field);
    if (raw === undefined) return undefined;
    if (!values.includes(raw as T)) {
      throw validationError([{ field, message: `${field} 取值不合法` }]);
    }
    return raw as T;
  };
  const chunkSizeInput = parseOptionalNumberField('chunk_size', MIN_CHUNK_SIZE, MAX_CHUNK_SIZE);
  const chunkOverlapInput = parseOptionalNumberField('chunk_overlap', 0, MAX_CHUNK_OVERLAP);
  const triggerMinSize = parseOptionalNumberField(
    'chunk_trigger_min_size',
    MIN_CHUNK_TRIGGER_SIZE,
    MAX_CHUNK_TRIGGER_SIZE,
  );
  const splitterRaw = parseSingleFormString(form, 'chunk_splitter');
  const params = resolveImportParams({
    ...(chunkSizeInput !== undefined ? { chunk_size: chunkSizeInput } : {}),
    ...(chunkOverlapInput !== undefined ? { chunk_overlap: chunkOverlapInput } : {}),
    ...(parseOptionalEnumField('training_type', ['chunk', 'qa'] as const) !== undefined
      ? { training_type: parseOptionalEnumField('training_type', ['chunk', 'qa'] as const) }
      : {}),
    ...(parseOptionalEnumField('chunk_setting_mode', ['auto', 'custom'] as const) !== undefined
      ? {
          chunk_setting_mode: parseOptionalEnumField('chunk_setting_mode', [
            'auto',
            'custom',
          ] as const),
        }
      : {}),
    ...(parseOptionalEnumField('chunk_trigger_type', ['minSize', 'forceChunk'] as const) !==
    undefined
      ? {
          chunk_trigger_type: parseOptionalEnumField('chunk_trigger_type', [
            'minSize',
            'forceChunk',
          ] as const),
        }
      : {}),
    ...(triggerMinSize !== undefined ? { chunk_trigger_min_size: triggerMinSize } : {}),
    ...(parseOptionalBoolField('index_prefix_title') !== undefined
      ? { index_prefix_title: parseOptionalBoolField('index_prefix_title') }
      : {}),
    ...(parseOptionalBoolField('auto_indexes') !== undefined
      ? { auto_indexes: parseOptionalBoolField('auto_indexes') }
      : {}),
    ...(parseOptionalBoolField('image_index') !== undefined
      ? { image_index: parseOptionalBoolField('image_index') }
      : {}),
    ...(parseOptionalEnumField('chunk_split_mode', [
      'auto',
      'paragraph',
      'size',
      'char',
      'sentence',
      'heading',
    ] as const) !== undefined
      ? {
          chunk_split_mode: parseOptionalEnumField('chunk_split_mode', [
            'auto',
            'paragraph',
            'size',
            'char',
            'sentence',
            'heading',
          ] as const),
        }
      : {}),
    ...(splitterRaw !== undefined && splitterRaw.trim() !== ''
      ? { chunk_splitter: splitterRaw.trim() }
      : {}),
    ...(parseOptionalBoolField('pre_clean_space') !== undefined
      ? { pre_clean_space: parseOptionalBoolField('pre_clean_space') }
      : {}),
    ...(parseOptionalBoolField('pre_remove_url') !== undefined
      ? { pre_remove_url: parseOptionalBoolField('pre_remove_url') }
      : {}),
    ...(parseOptionalBoolField('pre_trim_empty') !== undefined
      ? { pre_trim_empty: parseOptionalBoolField('pre_trim_empty') }
      : {}),
    ...(parseOptionalBoolField('custom_pdf_parse') !== undefined
      ? { custom_pdf_parse: parseOptionalBoolField('custom_pdf_parse') }
      : {}),
  });
  const chunkSize = params.chunk_size;
  const chunkOverlap = params.chunk_overlap;

  const duplicateRaw = parseSingleFormString(form, 'duplicate_policy');
  const duplicatePolicy =
    duplicateRaw === undefined
      ? 'reject'
      : parseWithSchema(z.enum(['reject', 'skip', 'overwrite', 'keep']), duplicateRaw);

  return {
    files,
    ...(collectionId !== undefined ? { collection_id: collectionId } : {}),
    chunk_size: chunkSize,
    chunk_overlap: chunkOverlap,
    params,
    duplicate_policy: duplicatePolicy,
  };
}

/** Validates the optional Idempotency-Key header before any side effect. */
export function parseIdempotencyKey(raw: string | null): string | null {
  if (raw === null) {
    return null;
  }
  const key = raw.trim();
  if (
    key.length === 0 ||
    key.length > MAX_IDEMPOTENCY_KEY_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(key)
  ) {
    throw validationError([
      {
        field: 'Idempotency-Key',
        message: `幂等键必须为 1-${MAX_IDEMPOTENCY_KEY_LENGTH} 个可打印字符`,
      },
    ]);
  }
  return key;
}

/** Parses offset pagination for a document's chunk list. */
export function parseChunkListQuery(url: URL): ChunkListQuery {
  const params = url.searchParams;
  const page = integerQuerySchema('page', 1, 1_000_000).safeParse(params.get('page') ?? '1');
  if (!page.success) {
    throw validationError(mapZodIssues(page.error));
  }
  const pageSize = integerQuerySchema('page_size', 1, 100).safeParse(
    params.get('page_size') ?? '20',
  );
  if (!pageSize.success) {
    throw validationError(mapZodIssues(pageSize.error));
  }
  const qRaw = params.get('q');
  if (qRaw !== null && Array.from(qRaw.trim()).length > MAX_QUERY_LENGTH) {
    throw validationError([
      { field: 'q', message: `搜索关键词不能超过 ${MAX_QUERY_LENGTH} 个字符` },
    ]);
  }
  const q = qRaw?.trim() ?? '';
  const focusChunkId = parseOptionalUuidQuery(params, 'focus_chunk_id') ?? null;
  return {
    page: page.data,
    page_size: pageSize.data,
    q: q === '' ? null : q,
    focus_chunk_id: focusChunkId,
  };
}

const updateChunkSchema = z
  .object({
    text: z
      .string()
      .trim()
      .min(1, '分块文本不能为空')
      .max(MAX_CHUNK_TEXT_LENGTH, `分块文本不能超过 ${MAX_CHUNK_TEXT_LENGTH} 个字符`)
      .optional(),
    enabled: z.boolean().optional(),
    tags: tagListSchema.optional(),
  })
  .strict();

/** Validates a strict PATCH body for one chunk; at least one mutable field is required. */
export function parseUpdateChunkPatch(raw: unknown): UpdateChunkPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const patch = parseWithSchema(updateChunkSchema, raw);
  if (Object.keys(patch).length === 0) {
    throw validationError([{ field: '', message: '至少需要提供一个待更新字段' }]);
  }
  return patch;
}

const chunkTextSchema = z
  .string()
  .trim()
  .min(1, '分块文本不能为空')
  .max(MAX_CHUNK_TEXT_LENGTH, `分块文本不能超过 ${MAX_CHUNK_TEXT_LENGTH} 个字符`);

const chunkIndexSchema = z
  .object({
    type: z.enum(CHUNK_INDEX_TYPES).optional(),
    text: chunkTextSchema,
  })
  .strict();

const createChunkSchema = z
  .object({
    text: chunkTextSchema,
    indexes: z
      .array(chunkIndexSchema)
      .max(MAX_CHUNK_INDEXES_PER_CHUNK, `每个分块最多 ${MAX_CHUNK_INDEXES_PER_CHUNK} 个自定义索引`)
      .optional(),
  })
  .strict();

/** Validates a POST /documents/{id}/chunks body (new data + optional custom indexes). */
export function parseCreateChunkInput(raw: unknown): CreateChunkInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const input = parseWithSchema(createChunkSchema, raw);
  return {
    text: input.text,
    indexes: (input.indexes ?? []).map((item) => ({
      type: item.type ?? 'custom',
      text: item.text,
    })),
  };
}

const createChunkIndexSchema = z
  .object({
    type: z.enum(CHUNK_INDEX_TYPES).optional(),
    text: chunkTextSchema,
  })
  .strict();

/** Validates a POST /chunks/{id}/indexes body. */
export function parseCreateChunkIndexInput(raw: unknown): CreateChunkIndexInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const input = parseWithSchema(createChunkIndexSchema, raw);
  return { type: input.type ?? 'custom', text: input.text };
}

const updateChunkIndexSchema = z
  .object({
    text: chunkTextSchema,
  })
  .strict();

/** Validates a PATCH /chunks/{id}/indexes/{indexId} body. */
export function parseUpdateChunkIndexInput(raw: unknown): UpdateChunkIndexInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  return parseWithSchema(updateChunkIndexSchema, raw);
}

const reindexDocumentSchema = z
  .object({
    ...importParamFields,
  })
  .strict();

/**
 * Validates optional reindex parameters (full import params accepted so the
 * retrain dialog can persist modified settings) and applies documented defaults.
 */
export function parseReindexDocumentInput(raw: unknown): ReindexDocumentInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const input = parseWithSchema(reindexDocumentSchema, raw);
  if (
    input.chunk_size !== undefined &&
    input.chunk_overlap !== undefined &&
    input.chunk_overlap >= input.chunk_size
  ) {
    throw validationError([
      { field: 'chunk_overlap', message: 'chunk_overlap 必须小于 chunk_size' },
    ]);
  }
  const params = resolveImportParams(input);
  return {
    chunk_size: params.chunk_size,
    chunk_overlap: params.chunk_overlap,
    params,
  };
}

const importUrlSchema = z
  .object({
    urls: z
      .array(z.string())
      .min(1, '至少需要提供一个 URL')
      .max(MAX_IMPORT_URLS, `单次最多导入 ${MAX_IMPORT_URLS} 个 URL`),
    selector: z.string().trim().min(1, '内容选择器不能为空').max(200, '内容选择器过长').optional(),
    duplicate_policy: z.enum(['reject', 'skip', 'overwrite', 'keep']).optional(),
    ...importParamFields,
  })
  .strict();

export interface CustomTextInput {
  name: string;
  text: string;
  params: ImportParams;
  duplicatePolicy: DuplicatePolicy;
}

const customTextSchema = z
  .object({
    name: z.string().trim().min(1, '资料名称不能为空').max(255, '资料名称最多 255 个字符'),
    text: z.string().min(1, '资料内容不能为空').max(500000, '资料内容最多 500000 个字符'),
    duplicate_policy: z.enum(['reject', 'skip', 'overwrite', 'keep']).optional(),
    ...importParamFields,
  })
  .strict();

function resolveImportParams(input: {
  chunk_size?: number;
  chunk_overlap?: number;
  [key: string]: unknown;
}): ImportParams {
  if (
    input.chunk_size !== undefined &&
    input.chunk_overlap !== undefined &&
    input.chunk_overlap >= input.chunk_size
  ) {
    throw validationError([
      { field: 'chunk_overlap', message: 'chunk_overlap 必须小于 chunk_size' },
    ]);
  }
  const params = normalizeImportParams(input);
  const effective = resolveEffectiveChunkParams(params);
  return { ...params, chunk_size: effective.chunkSize, chunk_overlap: effective.chunkOverlap };
}

/** Validates a custom-text import body; whitespace-only content is rejected. */
export function parseCustomTextInput(raw: unknown): CustomTextInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const parsed = customTextSchema.safeParse(raw);
  if (!parsed.success) {
    throw validationError(mapZodIssues(parsed.error));
  }
  if (!parsed.data.text.trim()) {
    throw validationError([{ field: 'text', message: '资料内容不能为空' }]);
  }
  return {
    name: parsed.data.name,
    text: parsed.data.text,
    params: resolveImportParams(parsed.data),
    duplicatePolicy: parsed.data.duplicate_policy ?? 'reject',
  };
}

export function parseImportUrlInput(raw: unknown): ImportUrlInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const parsed = importUrlSchema.safeParse(raw);
  if (!parsed.success) {
    throw validationError(mapZodIssues(parsed.error));
  }
  const urls: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < parsed.data.urls.length; index += 1) {
    const rawUrl = parsed.data.urls[index] ?? '';
    const normalized = normalizeHttpUrl(rawUrl);
    if (!normalized.ok) {
      if (normalized.kind === 'invalid') {
        throw validationError([{ field: `urls.${index}`, message: normalized.message }]);
      }
      throw new AppError({
        code: 'URL_FORBIDDEN',
        message: normalized.message,
        status: 400,
        details: { reason: normalized.reason, url_index: index },
      });
    }
    if (seen.has(normalized.href)) {
      throw validationError([
        { field: `urls.${index}`, message: '同一请求中不能重复导入相同的 URL' },
      ]);
    }
    seen.add(normalized.href);
    urls.push(normalized.href);
  }
  const selector = parsed.data.selector?.trim();
  const params = resolveImportParams(parsed.data);
  const duplicatePolicy = parsed.data.duplicate_policy ?? 'reject';
  return selector ? { urls, selector, params, duplicatePolicy } : { urls, params, duplicatePolicy };
}
