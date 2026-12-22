import 'server-only';
import pino, { type DestinationStream, type Logger } from 'pino';
import { getServerConfig } from '@/lib/config/server';

const REDACT_PATHS = [
  'password',
  'api_key',
  'apiKey',
  'authorization',
  'cookie',
  'code',
  'otp',
  'session_secret',
  'sessionSecret',
  'session_token',
  'sessionToken',
  'token',
  'set-cookie',
  'smtp_password',
  'ALIYUN_SMTP_PASSWORD',
  'app_encryption_key',
  'database_url',
  'redis_url',
  'email',
  'question',
  'answer',
  'headers.authorization',
  'headers.cookie',
  'req.headers.authorization',
  'req.headers.cookie',
  'res.headers["set-cookie"]',
  '*.password',
  '*.api_key',
  '*.apiKey',
  '*.authorization',
  '*.cookie',
  '*.code',
  '*.otp',
  '*.email',
  '*.question',
  '*.answer',
  '*.session_secret',
  '*.sessionSecret',
  '*.session_token',
  '*.sessionToken',
  '*.token',
  '*.set-cookie',
  '*.smtp_password',
  '*.app_encryption_key',
];

/** Runtime environment and optional streams used to construct a Pino logger. */
export interface LoggerOptions {
  env: 'development' | 'test' | 'production';
  destination?: DestinationStream;
  level?: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
}

/**
 * Creates a structured JSON logger with redaction of secrets and private content.
 *
 * @param options - Runtime environment and optional stream for tests.
 * @returns Configured Pino logger with ISO UTC timestamps.
 */
export function createLogger(options: LoggerOptions): Logger {
  const defaultLevel = options.env === 'test' ? 'silent' : 'info';
  return pino(
    {
      level: options.level ?? defaultLevel,
      base: { service: 'web', env: options.env },
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: {
        level: (label) => ({ level: label }),
      },
      redact: {
        paths: REDACT_PATHS,
        censor: '[REDACTED]',
      },
    },
    options.destination ?? pino.destination({ dest: 1, sync: true }),
  );
}

let defaultLogger: Logger | undefined;
let testLoggerOverride: Logger | undefined;

/** Returns the process-wide application logger after validated config loading. */
export function getLogger(): Logger {
  if (testLoggerOverride) {
    return testLoggerOverride;
  }
  if (!defaultLogger) {
    const config = getServerConfig();
    defaultLogger = createLogger({ env: config.nodeEnv });
  }
  return defaultLogger;
}

/** Overrides the logger in isolated tests so structured events can be inspected. */
export function setLoggerForTests(logger: Logger | undefined): void {
  testLoggerOverride = logger;
}

/** Clears the cached logger; intended only for isolated tests. */
export function resetLoggerForTests(): void {
  defaultLogger = undefined;
  testLoggerOverride = undefined;
}
