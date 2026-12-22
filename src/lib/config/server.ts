import 'server-only';
import { parseServerEnv, type ServerConfig } from './schema';

let cachedConfig: ServerConfig | undefined;

/**
 * Returns the validated server configuration, parsing once per process.
 *
 * Values are read from `process.env`; callers must never serialize the
 * returned object because it contains secrets.
 *
 * @throws {ConfigValidationError} When required variables or cross-field rules fail.
 */
export function getServerConfig(): ServerConfig {
  if (!cachedConfig) {
    cachedConfig = parseServerEnv(process.env);
  }
  return cachedConfig;
}

/** Clears the process-local config cache; intended only for isolated tests. */
export function resetServerConfigCacheForTests(): void {
  cachedConfig = undefined;
}
