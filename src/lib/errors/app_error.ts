/** Stable API error codes from `docs/api/api.md`. */
export type ErrorCode =
  | 'VALIDATION_FAILED'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'RESOURCE_NOT_FOUND'
  | 'CONFLICT'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'RATE_LIMITED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'QUOTA_EXCEEDED'
  | 'ENCRYPTION_FAILED'
  | 'QUEUE_UNAVAILABLE'
  | 'INTERNAL_ERROR'
  | 'SERVICE_UNAVAILABLE'
  | 'AUTH_CODE_INVALID'
  | 'AUTH_CODE_EXPIRED'
  | 'AUTH_EMAIL_RATE_LIMITED'
  | 'AUTH_IP_RATE_LIMITED'
  | 'AUTH_SMTP_FAILED'
  | 'ACCOUNT_SUSPENDED'
  | 'AUTH_ACCOUNT_NOT_FOUND'
  | 'AUTH_INVALID_CREDENTIALS'
  | 'EMAIL_ALREADY_REGISTERED'
  | 'PASSWORD_POLICY_VIOLATION'
  | 'RESET_TICKET_INVALID'
  | 'AUTH_LOGIN_RATE_LIMITED'
  | 'ACCOUNT_DELETE_CONFIRMATION_INVALID'
  | 'KB_NOT_FOUND'
  | 'KB_NAME_CONFLICT'
  | 'KB_LIMIT_EXCEEDED'
  | 'KB_TRAINING_IN_PROGRESS'
  | 'COLLECTION_NOT_FOUND'
  | 'COLLECTION_NAME_CONFLICT'
  | 'DOCUMENT_NOT_FOUND'
  | 'DOCUMENT_DUPLICATE'
  | 'DOCUMENT_TOO_LARGE'
  | 'DOCUMENT_TYPE_UNSUPPORTED'
  | 'DOCUMENT_QUOTA_EXCEEDED'
  | 'DOCUMENT_NOT_READY'
  | 'CHUNK_NOT_FOUND'
  | 'CHUNK_READONLY'
  | 'RETRIEVAL_LOG_NOT_FOUND'
  | 'ARCHIVE_INVALID_FILE'
  | 'ARCHIVE_LIMIT_EXCEEDED'
  | 'ARCHIVE_INVALID_TICKET'
  | 'ARCHIVE_UNAVAILABLE'
  | 'IMPORT_FAILED'
  | 'IMPORT_NOT_RETRYABLE'
  | 'IMPORT_NOT_CANCELLABLE'
  | 'URL_FORBIDDEN'
  | 'URL_FETCH_FAILED'
  | 'URL_TOO_LARGE'
  | 'URL_TIMEOUT'
  | 'TRASH_ITEM_NOT_FOUND'
  | 'CLEANUP_FAILED'
  | 'CHAT_SESSION_NOT_FOUND'
  | 'CHAT_RUN_NOT_FOUND'
  | 'CHAT_RUN_IN_PROGRESS'
  | 'FEEDBACK_NOT_FOUND'
  | 'MEMORY_NOT_FOUND'
  | 'MEMORY_LIMIT_EXCEEDED'
  | 'BACKUP_NOT_FOUND'
  | 'BACKUP_PASSWORD_WEAK'
  | 'BACKUP_DECRYPT_FAILED'
  | 'BACKUP_INVALID_FILE'
  | 'BACKUP_IMPORT_FAILED'
  | 'BACKUP_IN_PROGRESS'
  | 'MODEL_SERVICE_NOT_FOUND'
  | 'MODEL_NOT_FOUND'
  | 'MODEL_CONFIG_INVALID'
  | 'MODEL_IN_USE'
  | 'MODEL_NOT_CONFIGURED'
  | 'MODEL_UNAVAILABLE'
  | 'MODEL_CREDENTIAL_UNAVAILABLE'
  | 'OUTPUT_COMPLIANCE_BLOCKED'
  | 'SITE_CONFIG_INVALID'
  | 'LOGO_TYPE_UNSUPPORTED'
  | 'LOGO_TOO_LARGE'
  | 'LOGO_DIMENSIONS_INVALID';

/** Structured API error body matching the public error contract. */
export interface ErrorResponseBody {
  error: {
    code: ErrorCode;
    message: string;
    details?: Record<string, unknown>;
    request_id: string;
  };
}

/**
 * Typed application error carried across module boundaries.
 *
 * Business layers throw `AppError`; the HTTP layer maps it to a stable error
 * body and never exposes `cause` or stack traces to clients.
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;
  readonly headers: Record<string, string> | undefined;
  override readonly cause: unknown;

  constructor(options: {
    code: ErrorCode;
    message: string;
    status: number;
    details?: Record<string, unknown>;
    headers?: Record<string, string>;
    cause?: unknown;
  }) {
    super(options.message);
    this.name = 'AppError';
    this.code = options.code;
    this.status = options.status;
    this.details = options.details;
    this.headers = options.headers;
    this.cause = options.cause;
  }
}

/**
 * Converts a thrown value into the contract error body without leaking internals.
 *
 * Unknown exceptions are reported as `INTERNAL_ERROR`; only an `AppError`
 * controls the public status, code, message and details.
 */
export function toErrorResponse(
  error: unknown,
  requestId: string,
): { status: number; body: ErrorResponseBody } {
  if (error instanceof AppError) {
    const body: ErrorResponseBody = {
      error: {
        code: error.code,
        message: error.message,
        request_id: requestId,
        ...(error.details ? { details: error.details } : {}),
      },
    };
    return { status: error.status, body };
  }

  return {
    status: 500,
    body: {
      error: {
        code: 'INTERNAL_ERROR',
        message: '服务暂时不可用，请稍后重试',
        request_id: requestId,
      },
    },
  };
}
