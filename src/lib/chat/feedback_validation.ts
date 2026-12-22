import { AppError } from '@/lib/errors/app_error';

export const MAX_FEEDBACK_NOTE_LENGTH = 1000;
const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;
const MAX_PAGE = 1_000_000;

interface ValidationIssue {
  field: string;
  message: string;
}

export type FeedbackRating = 'up' | 'down';

export interface SubmitFeedbackInput {
  rating: FeedbackRating;
  note: string | null;
}

export interface UpdateFeedbackNoteInput {
  note: string | null;
}

export interface FeedbackListQuery {
  page: number;
  page_size: number;
}

function validationError(issues: ValidationIssue[]): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message: '请求参数校验失败',
    status: 400,
    details: { issues },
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

function normalizeNote(raw: unknown, field: string): string | null {
  if (typeof raw !== 'string') {
    throw validationError([{ field, message: 'note 必须为字符串' }]);
  }
  const trimmed = raw.trim();
  if (Array.from(trimmed).length > MAX_FEEDBACK_NOTE_LENGTH) {
    throw validationError([{ field, message: `note 不能超过 ${MAX_FEEDBACK_NOTE_LENGTH} 个字符` }]);
  }
  return trimmed.length === 0 ? null : trimmed;
}

/** Parses a strict feedback submission body with a required rating. */
export function parseSubmitFeedbackBody(raw: unknown): SubmitFeedbackInput {
  const value = requirePlainObject(raw);
  rejectUnknownKeys(value, ['rating', 'note']);
  if (value.rating !== 'up' && value.rating !== 'down') {
    throw validationError([{ field: 'rating', message: 'rating 必须为 up 或 down' }]);
  }
  let note: string | null = null;
  if ('note' in value && value.note !== undefined) {
    note = normalizeNote(value.note, 'note');
  }
  return { rating: value.rating, note };
}

/** Parses a strict note-only feedback update; status and rating cannot be supplied. */
export function parseUpdateFeedbackNoteBody(raw: unknown): UpdateFeedbackNoteInput {
  const value = requirePlainObject(raw);
  rejectUnknownKeys(value, ['note']);
  if (!('note' in value)) {
    throw validationError([{ field: 'note', message: 'note 为必填字段' }]);
  }
  return { note: normalizeNote(value.note, 'note') };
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

/** Parses feedback-list pagination (default 20, maximum 100). */
export function parseFeedbackListQuery(url: URL): FeedbackListQuery {
  const params = url.searchParams;
  return {
    page: parsePositiveIntegerParam(params.get('page'), 'page', DEFAULT_PAGE, MAX_PAGE),
    page_size: parsePositiveIntegerParam(
      params.get('page_size'),
      'page_size',
      DEFAULT_PAGE_SIZE,
      MAX_PAGE_SIZE,
    ),
  };
}
