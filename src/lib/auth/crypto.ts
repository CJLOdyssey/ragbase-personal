import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';

/** Normalizes an email address for storage, lookup and rate-limit keys. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Produces a non-reversible identifier for Redis keys without exposing PII. */
export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/** Produces a keyed hash for stored verification codes and audit IP values. */
export function hmacSha256Hex(value: string, secret: string): string {
  return createHmac('sha256', secret).update(value, 'utf8').digest('hex');
}

/** Compares two hexadecimal hashes without leaking timing information. */
export function constantTimeEqualHex(left: string, right: string): boolean {
  if (!/^[0-9a-f]+$/i.test(left) || !/^[0-9a-f]+$/i.test(right)) {
    return false;
  }
  const leftBuffer = Buffer.from(left.toLowerCase(), 'hex');
  const rightBuffer = Buffer.from(right.toLowerCase(), 'hex');
  if (leftBuffer.length === 0 || leftBuffer.length !== rightBuffer.length) {
    return false;
  }
  return timingSafeEqual(leftBuffer, rightBuffer);
}

/** Masks the local part of an email address for structured logging. */
export function maskEmail(email: string): string {
  const normalized = normalizeEmail(email);
  const atIndex = normalized.lastIndexOf('@');
  if (atIndex <= 0) {
    return '***';
  }
  const local = normalized.slice(0, atIndex);
  const domain = normalized.slice(atIndex + 1);
  return `${local.slice(0, 1)}***@${domain}`;
}

/** Derives a safe default display name from the email local part. */
export function defaultDisplayName(email: string): string {
  const normalized = normalizeEmail(email);
  const atIndex = normalized.indexOf('@');
  const local = (atIndex > 0 ? normalized.slice(0, atIndex) : normalized).trim();
  const name = local || '用户';
  return name.slice(0, 80);
}

/** Generates a cryptographically secure six-digit numeric verification code. */
export function generateSixDigitCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}
