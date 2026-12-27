import { z } from 'zod';
import { AppError } from '@/lib/errors/app_error';
import {
  reasoningEffortSchema,
  type ReasoningEffort,
} from '@/lib/model/validation';

export const MAX_CHAT_TITLE_LENGTH = 200;
export const MAX_CHAT_QUESTION_LENGTH = 4000;
export const MAX_SESSION_KB_COUNT = 50;
export const MAX_RUN_ATTACHMENTS = 5;
export const DEFAULT_CHAT_PAGE = 1;
export const DEFAULT_CHAT_PAGE_SIZE = 20;
export const MAX_CHAT_PAGE_SIZE = 100;

export interface ChatListQuery {
  page: number;
  page_size: number;
}

export interface CreateSessionInput {
  title?: string;
  kb_ids: string[];
  /** 新会话的模型偏好；缺省时沿用账户默认绑定。 */
  model_id?: string;
}

export interface UpdateSessionInput {
  title?: string;
  /** 会话级模型偏好；null 表示清除，回到账户默认。 */
  model_id?: string | null;
}

export interface CreateRunInput {
  question: string;
  /** 本次提问指定的模型；缺省时回落到账户默认绑定。 */
  model_id?: string;
  kb_ids?: string[];
  attachment_document_ids: string[];
  /** Optional per-question reasoning effort; omitted means provider default. */
  reasoning_effort?: ReasoningEffort;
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

const uuidSchema = z
  .string()
  .trim()
  .uuid('ID 必须为合法的 UUID')
  .transform((value) => value.toLowerCase());

const kbIdsSchema = z
  .array(uuidSchema)
  .max(MAX_SESSION_KB_COUNT, `知识库数量不能超过 ${MAX_SESSION_KB_COUNT} 个`)
  .transform((items) => Array.from(new Set(items)));

const titleSchema = z
  .string()
  .trim()
  .refine(
    (value) => Array.from(value).length >= 1 && Array.from(value).length <= MAX_CHAT_TITLE_LENGTH,
    `会话标题长度必须为 1-${MAX_CHAT_TITLE_LENGTH} 个字符`,
  );

const createSessionSchema = z
  .object({
    title: titleSchema.optional(),
    kb_ids: kbIdsSchema.optional(),
    model_id: uuidSchema.optional(),
  })
  .strict();

const updateSessionSchema = z
  .object({
    title: titleSchema.optional(),
    model_id: uuidSchema.nullable().optional(),
  })
  .strict()
  .refine(
    (value) => value.title !== undefined || value.model_id !== undefined,
    '至少需要修改标题或模型',
  );

const attachmentSchema = z.object({ document_id: uuidSchema }).strict();

const createRunSchema = z
  .object({
    question: z
      .string()
      .trim()
      .refine((value) => Array.from(value).length >= 1, '问题不能为空')
      .refine(
        (value) => Array.from(value).length <= MAX_CHAT_QUESTION_LENGTH,
        `问题不能超过 ${MAX_CHAT_QUESTION_LENGTH} 个字符`,
      ),
    kb_ids: kbIdsSchema.optional(),
    attachments: z
      .array(attachmentSchema)
      .max(MAX_RUN_ATTACHMENTS, `附件数量不能超过 ${MAX_RUN_ATTACHMENTS} 个`)
      .optional(),
    reasoning_effort: reasoningEffortSchema.optional(),
    model_id: uuidSchema.optional(),
  })
  .strict();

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

/** Parses chat session pagination (default 20, maximum 100). */
export function parseChatListQuery(url: URL): ChatListQuery {
  const params = url.searchParams;
  return {
    page: parsePositiveIntegerParam(params.get('page'), 'page', DEFAULT_CHAT_PAGE, 1_000_000),
    page_size: parsePositiveIntegerParam(
      params.get('page_size'),
      'page_size',
      DEFAULT_CHAT_PAGE_SIZE,
      MAX_CHAT_PAGE_SIZE,
    ),
  };
}

/** Parses the strict conversation creation body. */
export function parseCreateSessionBody(raw: unknown): CreateSessionInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const result = createSessionSchema.safeParse(raw);
  if (!result.success) {
    throw validationError(mapZodIssues(result.error));
  }
  return {
    ...(result.data.title !== undefined ? { title: result.data.title } : {}),
    kb_ids: result.data.kb_ids ?? [],
    ...(result.data.model_id !== undefined ? { model_id: result.data.model_id } : {}),
  };
}

/** Parses the strict conversation title update body. */
export function parseUpdateSessionBody(raw: unknown): UpdateSessionInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const result = updateSessionSchema.safeParse(raw);
  if (!result.success) {
    throw validationError(mapZodIssues(result.error));
  }
  return result.data;
}

/** Parses the strict run creation body, normalizing attachment order and uniqueness. */
export function parseCreateRunBody(raw: unknown): CreateRunInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const result = createRunSchema.safeParse(raw);
  if (!result.success) {
    throw validationError(mapZodIssues(result.error));
  }
  const attachmentIds = (result.data.attachments ?? []).map((item) => item.document_id);
  return {
    question: result.data.question,
    ...(result.data.kb_ids !== undefined ? { kb_ids: result.data.kb_ids } : {}),
    ...(result.data.model_id !== undefined ? { model_id: result.data.model_id } : {}),
    attachment_document_ids: Array.from(new Set(attachmentIds)),
    ...(result.data.reasoning_effort !== undefined
      ? { reasoning_effort: result.data.reasoning_effort }
      : {}),
  };
}

/** Builds the default title from the first question (at most 30 characters). */
export function deriveSessionTitle(question: string): string {
  return Array.from(question.trim()).slice(0, 30).join('');
}
