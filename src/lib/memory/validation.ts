import { z } from 'zod';
import { AppError } from '@/lib/errors/app_error';

export const MAX_MEMORY_CONTENT_LENGTH = 500;
export const MAX_PROMPT_MEMORIES = 20;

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

function contentLengthLimitError(): AppError {
  return new AppError({
    code: 'MEMORY_LIMIT_EXCEEDED',
    message: `单条长期记忆不能超过 ${MAX_MEMORY_CONTENT_LENGTH} 个字符`,
    status: 409,
    details: { resource: 'content_length', limit: MAX_MEMORY_CONTENT_LENGTH },
  });
}

function requirePlainObject(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  return raw as Record<string, unknown>;
}

function rejectUnknownKeys(value: Record<string, unknown>, allowed: string[]): void {
  const unknownKeys = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknownKeys.length > 0) {
    throw validationError(unknownKeys.map((field) => ({ field, message: '不允许的字段' })));
  }
}

function parseMemoryContent(raw: unknown): string {
  if (typeof raw !== 'string') {
    throw validationError([{ field: 'content', message: '长期记忆内容必须为字符串' }]);
  }
  const content = raw.trim();
  if (Array.from(content).length === 0) {
    throw validationError([{ field: 'content', message: '长期记忆内容不能为空' }]);
  }
  if (Array.from(content).length > MAX_MEMORY_CONTENT_LENGTH) {
    throw contentLengthLimitError();
  }
  return content;
}

export interface CreateMemoryInput {
  content: string;
}

/** Parses a strict long-term-memory creation body and trims content. */
export function parseCreateMemoryBody(raw: unknown): CreateMemoryInput {
  const value = requirePlainObject(raw);
  rejectUnknownKeys(value, ['content']);
  return { content: parseMemoryContent(value.content) };
}

export interface UpdateMemoryInput {
  content?: string;
  enabled?: boolean;
}

/** Parses a strict partial memory update; at least one mutable field is required. */
export function parseUpdateMemoryBody(raw: unknown): UpdateMemoryInput {
  const value = requirePlainObject(raw);
  rejectUnknownKeys(value, ['content', 'enabled']);
  if (!('content' in value) && !('enabled' in value)) {
    throw validationError([{ field: '', message: '至少需要提供一个可更新字段' }]);
  }
  const result: UpdateMemoryInput = {};
  if ('content' in value) {
    result.content = parseMemoryContent(value.content);
  }
  if ('enabled' in value) {
    if (typeof value.enabled !== 'boolean') {
      throw validationError([{ field: 'enabled', message: 'enabled 必须为布尔值' }]);
    }
    result.enabled = value.enabled;
  }
  return result;
}

export interface MemorySettingsInput {
  enabled: boolean;
}

/** Parses the strict memory master-switch update body. */
export function parseMemorySettingsBody(raw: unknown): MemorySettingsInput {
  const value = requirePlainObject(raw);
  rejectUnknownKeys(value, ['enabled']);
  const result = z.object({ enabled: z.boolean() }).strict().safeParse(value);
  if (!result.success) {
    throw validationError(
      result.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'enabled',
        message: issue.message,
      })),
    );
  }
  return result.data;
}
