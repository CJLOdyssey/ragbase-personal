/** Extracts PostgreSQL error metadata from Drizzle-wrapped driver errors. */
export interface PgErrorDetails {
  code?: string;
  constraint?: string;
}

/**
 * Walks the `cause` chain of a Drizzle query error and returns the first
 * PostgreSQL error code and constraint name it finds.
 */
export function readPgError(error: unknown): PgErrorDetails {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth += 1) {
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown };
    if (typeof candidate.code === 'string') {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined,
      };
    }
    current = candidate.cause;
  }
  return {};
}

/** Returns true when the error is a unique violation for one of the given constraints. */
export function isUniqueConstraintViolation(error: unknown, constraints: string[]): boolean {
  const details = readPgError(error);
  if (details.code !== '23505') {
    return false;
  }
  return details.constraint === undefined || constraints.includes(details.constraint);
}
