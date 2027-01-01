import 'server-only';
import { AppError } from '@/lib/errors/app_error';

/** Upstream HTTP statuses that indicate the current key should be rotated. */
export const KEY_ROTATION_HTTP_STATUSES = [401, 429] as const;

/**
 * Returns the upstream HTTP status recorded on a provider AppError, when known.
 * Clients attach it as `details.upstream_status` so callers can decide whether
 * another enabled key may succeed without parsing error messages.
 */
export function upstreamHttpStatus(error: unknown): number | null {
  if (!(error instanceof AppError)) return null;
  const status = error.details?.upstream_status;
  return typeof status === 'number' && Number.isInteger(status) ? status : null;
}

export function isKeyRotationStatus(status: number | null | undefined): boolean {
  return (
    typeof status === 'number' && (KEY_ROTATION_HTTP_STATUSES as readonly number[]).includes(status)
  );
}

/** Only HTTP 401/429 are key-level failures worth trying the next enabled key. */
export function isKeyRotationError(error: unknown): boolean {
  return isKeyRotationStatus(upstreamHttpStatus(error));
}

/**
 * Runs one attempt per enabled key in order until one succeeds. Only 401/429
 * failures rotate to the next key. A non-key failure stops immediately; when
 * every key fails with a key-level error the original (first key) error is
 * rethrown unchanged.
 */
function missingServiceKeysError(): AppError {
  return new AppError({
    code: 'MODEL_CONFIG_INVALID',
    message: '该服务商尚未配置 API 密钥，请先在密钥列表新增密钥',
    status: 400,
  });
}

export async function withKeyRotation<T>(
  apiKeys: readonly string[],
  attempt: (apiKey: string, index: number) => Promise<T>,
): Promise<T> {
  if (apiKeys.length === 0) throw missingServiceKeysError();
  let originalError: unknown;
  for (let index = 0; index < apiKeys.length; index += 1) {
    try {
      return await attempt(apiKeys[index] as string, index);
    } catch (error) {
      if (index === 0) originalError = error;
      if (!isKeyRotationError(error)) throw error;
      if (index === apiKeys.length - 1) throw originalError;
    }
  }
  throw originalError;
}

/**
 * Streaming variant of {@link withKeyRotation}: rotates only while nothing has
 * been yielded yet (before the first byte reaches the caller). Once a chunk has
 * been emitted, or the failure is not a key-level 401/429, the error propagates
 * as-is; exhausting every key rethrows the original error.
 */
export async function* streamWithKeyRotation<T>(
  apiKeys: readonly string[],
  open: (apiKey: string, index: number) => AsyncGenerator<T, void, void>,
): AsyncGenerator<T, void, void> {
  if (apiKeys.length === 0) throw missingServiceKeysError();
  let originalError: unknown;
  for (let index = 0; index < apiKeys.length; index += 1) {
    let emitted = false;
    try {
      for await (const event of open(apiKeys[index] as string, index)) {
        emitted = true;
        yield event;
      }
      return;
    } catch (error) {
      if (index === 0) originalError = error;
      if (emitted || !isKeyRotationError(error)) throw error;
      if (index === apiKeys.length - 1) throw originalError;
    }
  }
  throw originalError;
}
