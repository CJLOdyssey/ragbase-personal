import { randomUUID } from 'node:crypto';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * Reuses a client-supplied request ID only when it is safe for logs and headers.
 *
 * Invalid or missing candidates are replaced with an unpredictable
 * server-generated `req_` identifier so every response can be correlated.
 */
export function resolveRequestId(candidate: string | null | undefined): string {
  if (candidate && REQUEST_ID_PATTERN.test(candidate)) {
    return candidate;
  }
  return `req_${randomUUID()}`;
}
