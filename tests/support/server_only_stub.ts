/**
 * Test-only replacement for the `server-only` marker package.
 *
 * Vitest runs server modules in a plain Node environment rather than the
 * React Server Components condition where the real marker resolves to an
 * empty module. Production builds still use the real package to reject
 * accidental client imports.
 */
export {};
