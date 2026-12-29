import { z } from 'zod';

const PLACEHOLDER_PATTERN =
  /(replace_with|changeme|your[_-]?(?:api[_-]?key|secret|password)|^<.*>$)/i;
const EMBEDDING_DIMENSION = 2048;

const emptyToUndefined = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    return value;
  }
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
};

const optionalString = () =>
  z.preprocess(emptyToUndefined, z.string().trim().min(1, 'must not be empty').optional());

const requiredString = (label = 'must not be empty') =>
  z.preprocess(emptyToUndefined, z.string().trim().min(1, label));

const stringWithDefault = (defaultValue: string) =>
  z.preprocess((value) => emptyToUndefined(value) ?? defaultValue, z.string().trim().min(1));

const secretString = () =>
  z.preprocess(
    emptyToUndefined,
    z
      .string()
      .min(1, 'must not be empty')
      .refine((value) => !PLACEHOLDER_PATTERN.test(value), 'must not be a placeholder')
      .optional(),
  );

const requiredSecretString = () =>
  z.preprocess(
    emptyToUndefined,
    z
      .string()
      .min(1, 'must not be empty')
      .refine((value) => !PLACEHOLDER_PATTERN.test(value), 'must not be a placeholder'),
  );

const KEY_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,15}$/;
const KEY_BYTES = 32;
const BASE64_KEY_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

/** Parses `keyId:base64Key,keyId:base64Key` into an ordered id → key map. */
export function parsePreviousKeyRing(raw: string | undefined): Map<string, string> {
  const ring = new Map<string, string>();
  if (!raw) {
    return ring;
  }
  for (const entry of raw.split(',')) {
    const trimmed = entry.trim();
    if (trimmed === '') {
      continue;
    }
    const separator = trimmed.indexOf(':');
    if (separator <= 0) {
      continue;
    }
    const keyId = trimmed.slice(0, separator).trim();
    const key = trimmed.slice(separator + 1).trim();
    // Only well-formed 32-byte keys enter the ring; a malformed entry must not
    // silently degrade every decryption that depends on the retired key.
    if (!KEY_ID_PATTERN.test(keyId) || !BASE64_KEY_PATTERN.test(key)) {
      continue;
    }
    if (
      Buffer.from(key, 'base64').length !== KEY_BYTES ||
      Buffer.from(key, 'base64').toString('base64') !== key
    ) {
      continue;
    }
    ring.set(keyId, key);
  }
  return ring;
}

function isValidPreviousKeyRing(raw: string | undefined): boolean {
  if (!raw) {
    return true;
  }
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
  if (entries.length === 0) {
    return false;
  }
  const seen = new Set<string>();
  for (const entry of entries) {
    const separator = entry.indexOf(':');
    if (separator <= 0) {
      return false;
    }
    const keyId = entry.slice(0, separator).trim();
    const key = entry.slice(separator + 1).trim();
    if (!KEY_ID_PATTERN.test(keyId) || seen.has(keyId)) {
      return false;
    }
    if (!BASE64_KEY_PATTERN.test(key) || Buffer.from(key, 'base64').length !== 32) {
      return false;
    }
    if (Buffer.from(key, 'base64').toString('base64') !== key) {
      return false;
    }
    seen.add(keyId);
  }
  return true;
}

const urlString = (optional = false) => {
  const base = z
    .string()
    .url('must be a valid URL')
    .refine((value) => {
      const protocol = new URL(value).protocol;
      return protocol === 'http:' || protocol === 'https:';
    }, 'must use http or https protocol');
  return z.preprocess(emptyToUndefined, optional ? base.optional() : base);
};

const optionalUrlString = () => urlString(true);

const booleanWithDefault = (defaultValue: boolean) =>
  z.preprocess(
    (value) => emptyToUndefined(value) ?? String(defaultValue),
    z.enum(['true', 'false']).transform((value) => value === 'true'),
  );

const integerWithDefault = (
  defaultValue: number,
  constraints?: (schema: z.ZodNumber) => z.ZodNumber,
) =>
  z.preprocess(
    (value) => {
      const resolved = emptyToUndefined(value) ?? String(defaultValue);
      return resolved;
    },
    z.coerce.number().pipe(constraints ? constraints(z.number().int()) : z.number().int()),
  );

const nonEmptyUrlOrEmpty = (emptyIsUndefined: boolean) => urlString(emptyIsUndefined);

const isPlaceholder = (value: string): boolean => PLACEHOLDER_PATTERN.test(value);

const isValidEmail = (value: string): boolean => z.string().email().safeParse(value).success;

const emailListSchema = () =>
  z.preprocess(
    (value) => emptyToUndefined(value) ?? '',
    z
      .string()
      .transform((value) =>
        Array.from(
          new Set(
            value
              .split(',')
              .map((item) => item.trim().toLowerCase())
              .filter(Boolean),
          ),
        ),
      )
      .refine(
        (emails) => emails.every((email) => isValidEmail(email)),
        'must contain only comma-separated valid email addresses',
      ),
  );

const isAllowedSiteAssetUrl = (value: string): boolean => {
  const lower = value.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('file:') ||
    lower.includes('vbscript:')
  ) {
    return false;
  }
  if (value.startsWith('/assets/')) {
    return /^\/assets\/[A-Za-z0-9_./-]+$/.test(value);
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const baseEnvSchema = z.object({
  NODE_ENV: z.preprocess(
    (value) => emptyToUndefined(value) ?? 'development',
    z.enum(['development', 'test', 'production']),
  ),
  PORT: integerWithDefault(3000, (schema) => schema.min(1).max(65535)),
  PUBLIC_BASE_URL: z.preprocess(
    emptyToUndefined,
    z
      .string()
      .url('must be a valid URL')
      .refine((value) => {
        const parsed = new URL(value);
        return (
          (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
          parsed.pathname === '/' &&
          !parsed.search &&
          !parsed.hash &&
          !value.endsWith('/') &&
          !parsed.username &&
          !parsed.password
        );
      }, 'must be an origin URL without credentials, path, query, hash or trailing slash'),
  ),
  APP_NAME: stringWithDefault('RagBase').refine(
    (value) => value.length <= 80,
    'must be at most 80 characters',
  ),
  ADMIN_EMAILS: emailListSchema(),
  AUTH_ALLOWED_EMAILS: emailListSchema(),
  DATABASE_URL: requiredString('must not be empty'),
  REDIS_URL: requiredString('must not be empty'),
  SESSION_SECRET: requiredSecretString().refine(
    (value) => Buffer.byteLength(value, 'utf8') >= 32,
    'must be at least 32 bytes',
  ),
  APP_ENCRYPTION_KEY: requiredSecretString().refine((value) => {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
      return false;
    }
    const decoded = Buffer.from(value, 'base64');
    return decoded.length === 32 && decoded.toString('base64') === value;
  }, 'must be base64-encoded 32-byte key'),
  // Envelope encryption key id. Rotating the master key means publishing a new
  // key id here and keeping the retired key in APP_ENCRYPTION_PREVIOUS_KEYS so
  // existing ciphertext stays decryptable until it is re-encrypted.
  APP_ENCRYPTION_KEY_ID: stringWithDefault('k1').refine(
    (value) => /^[a-z0-9][a-z0-9_-]{0,15}$/.test(value),
    'must match ^[a-z0-9][a-z0-9_-]{0,15}$',
  ),
  APP_ENCRYPTION_PREVIOUS_KEYS: secretString().refine(isValidPreviousKeyRing, {
    message: 'must be comma separated <keyId>:<base64-32-byte-key> pairs with unique ids',
  }),
  ALIYUN_OSS_REGION: stringWithDefault('cn-guangzhou'),
  ALIYUN_OSS_ENDPOINT: optionalUrlString(),
  ALIYUN_OSS_BUCKET: optionalString(),
  ALIYUN_OSS_ACCESS_KEY_ID: secretString(),
  ALIYUN_OSS_ACCESS_KEY_SECRET: secretString(),
  ALIYUN_OSS_PREFIX: stringWithDefault('ragbase/'),
  ALIYUN_SMTP_HOST: optionalString(),
  ALIYUN_SMTP_PORT: integerWithDefault(465, (schema) => schema.min(1).max(65535)),
  ALIYUN_SMTP_SECURE: booleanWithDefault(true),
  ALIYUN_SMTP_USER: optionalString(),
  ALIYUN_SMTP_PASSWORD: secretString(),
  MAIL_FROM: optionalString().refine(
    (value) => value === undefined || (value.includes('@') && !isPlaceholder(value)),
    'must contain an email address',
  ),
  AI_PRIMARY_PROVIDER: optionalString(),
  AI_PRIMARY_BASE_URL: nonEmptyUrlOrEmpty(true),
  AI_PRIMARY_CHAT_MODEL: optionalString(),
  AI_PRIMARY_API_KEY: secretString(),
  AI_EMBEDDING_PROVIDER: optionalString(),
  AI_EMBEDDING_BASE_URL: nonEmptyUrlOrEmpty(true),
  AI_EMBEDDING_MODEL: optionalString(),
  AI_EMBEDDING_API_KEY: secretString(),
  AI_EMBEDDING_DIMENSION: z.preprocess(
    (value) => emptyToUndefined(value) ?? String(EMBEDDING_DIMENSION),
    z.coerce
      .number()
      .pipe(z.number().int())
      .refine((value) => value === EMBEDDING_DIMENSION, {
        message: `must be ${EMBEDDING_DIMENSION}`,
      }),
  ),
  AI_FALLBACK_ENABLED: booleanWithDefault(false),
  AI_FALLBACK_PROVIDER: optionalString(),
  AI_FALLBACK_BASE_URL: nonEmptyUrlOrEmpty(true),
  AI_FALLBACK_CHAT_MODEL: optionalString(),
  AI_FALLBACK_API_KEY: secretString(),
  AI_FALLBACK_MAX_COMPLETION_TOKENS: integerWithDefault(2048, (schema) => schema.positive()),
  RAG_CHUNK_SIZE: integerWithDefault(1000, (schema) => schema.min(200).max(4000)),
  RAG_CHUNK_OVERLAP: integerWithDefault(64, (schema) => schema.min(0).max(400)),
  RAG_EMBEDDING_BATCH_SIZE: integerWithDefault(16, (schema) => schema.min(1).max(64)),
  RAG_TOP_K: integerWithDefault(5, (schema) => schema.min(1).max(20)),
  RAG_SIMILARITY_THRESHOLD: z.preprocess(
    (value) => emptyToUndefined(value) ?? '0.35',
    z.coerce.number().pipe(z.number().min(0).max(1)),
  ),
  RAG_HYBRID_KEYWORD_WEIGHT: z.preprocess(
    (value) => emptyToUndefined(value) ?? '0.35',
    z.coerce.number().pipe(z.number().min(0).max(1)),
  ),
  RAG_HYBRID_VECTOR_WEIGHT: z.preprocess(
    (value) => emptyToUndefined(value) ?? '0.65',
    z.coerce.number().pipe(z.number().min(0).max(1)),
  ),
  RAG_RERANK_ENABLED: booleanWithDefault(false),
  RAG_RERANK_THRESHOLD: z.preprocess(
    (value) => emptyToUndefined(value) ?? '0.8',
    z.coerce.number().pipe(z.number().min(0).max(1)),
  ),
  RAG_RERANK_TIMEOUT_MS: integerWithDefault(5000, (schema) => schema.min(100).max(60000)),
  RAG_RERANK_CANDIDATE_LIMIT: integerWithDefault(20, (schema) => schema.min(1).max(50)),
  RAG_QUERY_REWRITE_ENABLED: booleanWithDefault(true),
  RAG_QUERY_DECOMPOSITION_ENABLED: booleanWithDefault(true),
  RAG_INDEX_ENRICHMENT_ENABLED: booleanWithDefault(true),
  QUOTA_MAX_FILE_MB: integerWithDefault(20, (schema) => schema.positive()),
  QUOTA_MAX_IMAGE_MB: integerWithDefault(10, (schema) => schema.positive()),
  QUOTA_MAX_FILES_PER_IMPORT: integerWithDefault(5, (schema) => schema.min(1).max(5)),
  QUOTA_STORAGE_BYTES: z.preprocess(
    (value) => emptyToUndefined(value) ?? '1073741824',
    z.coerce.number().pipe(z.number().int().positive().safe()),
  ),
  QUOTA_MAX_KBS: integerWithDefault(50, (schema) => schema.positive()),
  QUOTA_MAX_DOCUMENTS: integerWithDefault(2000, (schema) => schema.positive()),
  QUOTA_MAX_MEMORIES: integerWithDefault(200, (schema) => schema.positive().max(5000)),
  SITE_LOGO_URL: stringWithDefault('/assets/logo/default_logo.svg'),
  SITE_FAVICON_URL: stringWithDefault('/assets/logo/default_favicon.svg'),
});

const databaseUrlSchema = z
  .string()
  .url('must be a valid URL')
  .refine((value) => {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:') &&
      Boolean(parsed.username) &&
      Boolean(parsed.password) &&
      Boolean(parsed.pathname && parsed.pathname !== '/')
    );
  }, 'must be a PostgreSQL URL with username, password and database name');

const redisUrlSchema = z
  .string()
  .url('must be a valid URL')
  .refine((value) => {
    const parsed = new URL(value);
    return parsed.protocol === 'redis:' || parsed.protocol === 'rediss:';
  }, 'must be a Redis URL');

const validatedBaseSchema = baseEnvSchema
  .extend({
    DATABASE_URL: databaseUrlSchema,
    REDIS_URL: redisUrlSchema,
    SITE_LOGO_URL: stringWithDefault('/assets/logo/default_logo.svg').refine(
      isAllowedSiteAssetUrl,
      'must be an https URL or an /assets/ path without dangerous protocols',
    ),
    SITE_FAVICON_URL: stringWithDefault('/assets/logo/default_favicon.svg').refine(
      isAllowedSiteAssetUrl,
      'must be an https URL or an /assets/ path without dangerous protocols',
    ),
  })
  .superRefine((value, ctx) => {
    const issue = (path: (string | number)[], message: string) => {
      ctx.addIssue({ code: 'custom', path, message });
    };

    if (value.RAG_CHUNK_OVERLAP >= value.RAG_CHUNK_SIZE) {
      issue(['RAG_CHUNK_OVERLAP'], 'must be smaller than RAG_CHUNK_SIZE');
    }
    if (Math.abs(value.RAG_HYBRID_KEYWORD_WEIGHT + value.RAG_HYBRID_VECTOR_WEIGHT - 1) > 0.001) {
      issue(['RAG_HYBRID_KEYWORD_WEIGHT'], 'keyword and vector weights must sum to 1');
    }
    if (value.QUOTA_STORAGE_BYTES < value.QUOTA_MAX_FILE_MB * 1024 * 1024) {
      issue(['QUOTA_STORAGE_BYTES'], 'must be at least QUOTA_MAX_FILE_MB megabytes');
    }

    const ossConfigured = Boolean(
      value.ALIYUN_OSS_ENDPOINT ||
      value.ALIYUN_OSS_BUCKET ||
      value.ALIYUN_OSS_ACCESS_KEY_ID ||
      value.ALIYUN_OSS_ACCESS_KEY_SECRET,
    );
    if (
      ossConfigured &&
      (!value.ALIYUN_OSS_ENDPOINT ||
        !value.ALIYUN_OSS_BUCKET ||
        !value.ALIYUN_OSS_ACCESS_KEY_ID ||
        !value.ALIYUN_OSS_ACCESS_KEY_SECRET)
    ) {
      issue(
        ['ALIYUN_OSS_ENDPOINT'],
        'OSS endpoint, bucket, access key id and access key secret must be configured together',
      );
    }

    const smtpConfigured = Boolean(
      value.ALIYUN_SMTP_HOST ||
      value.ALIYUN_SMTP_USER ||
      value.ALIYUN_SMTP_PASSWORD ||
      value.MAIL_FROM,
    );
    if (
      smtpConfigured &&
      (!value.ALIYUN_SMTP_HOST ||
        !value.ALIYUN_SMTP_USER ||
        !value.ALIYUN_SMTP_PASSWORD ||
        !value.MAIL_FROM)
    ) {
      issue(
        ['ALIYUN_SMTP_HOST'],
        'SMTP host, user, password and MAIL_FROM must be configured together',
      );
    }

    const primaryConfigured = Boolean(
      value.AI_PRIMARY_PROVIDER ||
      value.AI_PRIMARY_BASE_URL ||
      value.AI_PRIMARY_CHAT_MODEL ||
      value.AI_PRIMARY_API_KEY,
    );
    if (
      primaryConfigured &&
      (!value.AI_PRIMARY_PROVIDER || !value.AI_PRIMARY_BASE_URL || !value.AI_PRIMARY_CHAT_MODEL)
    ) {
      issue(
        ['AI_PRIMARY_PROVIDER'],
        'primary provider, base URL and chat model must be configured together',
      );
    }

    const embeddingConfigured = Boolean(
      value.AI_EMBEDDING_PROVIDER ||
      value.AI_EMBEDDING_BASE_URL ||
      value.AI_EMBEDDING_MODEL ||
      value.AI_EMBEDDING_API_KEY,
    );
    if (
      embeddingConfigured &&
      (!value.AI_EMBEDDING_PROVIDER || !value.AI_EMBEDDING_BASE_URL || !value.AI_EMBEDDING_MODEL)
    ) {
      issue(
        ['AI_EMBEDDING_PROVIDER'],
        'embedding provider, base URL and model must be configured together',
      );
    }

    if (value.AI_FALLBACK_ENABLED) {
      if (
        !value.AI_FALLBACK_PROVIDER ||
        !value.AI_FALLBACK_BASE_URL ||
        !value.AI_FALLBACK_CHAT_MODEL ||
        !value.AI_FALLBACK_API_KEY
      ) {
        issue(
          ['AI_FALLBACK_ENABLED'],
          'enabled fallback requires provider, base URL, chat model and API key',
        );
      }
    }

    const providerFields: Array<[string, string | undefined]> = [
      ['AI_PRIMARY_PROVIDER', value.AI_PRIMARY_PROVIDER],
      ['AI_EMBEDDING_PROVIDER', value.AI_EMBEDDING_PROVIDER],
      ['AI_FALLBACK_PROVIDER', value.AI_FALLBACK_PROVIDER],
    ];
    for (const [field, provider] of providerFields) {
      if (provider && !/^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/.test(provider)) {
        issue(
          [field],
          'provider must contain only letters, digits, underscores or hyphens and be at most 40 characters',
        );
      }
    }

    const normalizePresetBaseUrl = (raw: string | undefined): string => {
      if (!raw) {
        return '';
      }
      try {
        return new URL(raw).toString().replace(/\/+$/, '');
      } catch {
        return raw.replace(/\/+$/, '');
      }
    };
    const presetConnections = [
      {
        provider: value.AI_PRIMARY_PROVIDER,
        baseUrl: value.AI_PRIMARY_BASE_URL,
        key: value.AI_PRIMARY_API_KEY,
        keyField: 'AI_PRIMARY_API_KEY',
      },
      {
        provider: value.AI_EMBEDDING_PROVIDER,
        baseUrl: value.AI_EMBEDDING_BASE_URL,
        key: value.AI_EMBEDDING_API_KEY,
        keyField: 'AI_EMBEDDING_API_KEY',
      },
      ...(value.AI_FALLBACK_ENABLED
        ? [
            {
              provider: value.AI_FALLBACK_PROVIDER,
              baseUrl: value.AI_FALLBACK_BASE_URL,
              key: value.AI_FALLBACK_API_KEY,
              keyField: 'AI_FALLBACK_API_KEY',
            },
          ]
        : []),
    ].filter((item) => Boolean(item.provider && item.baseUrl && item.key));
    for (let i = 0; i < presetConnections.length; i += 1) {
      const first = presetConnections[i];
      if (!first) {
        continue;
      }
      for (let j = i + 1; j < presetConnections.length; j += 1) {
        const second = presetConnections[j];
        if (!second) {
          continue;
        }
        if (
          first.provider?.trim().toLowerCase() === second.provider?.trim().toLowerCase() &&
          normalizePresetBaseUrl(first.baseUrl) === normalizePresetBaseUrl(second.baseUrl) &&
          first.key !== second.key
        ) {
          issue(
            [second.keyField],
            `must match ${first.keyField} when presets share the same provider and Base URL`,
          );
        }
      }
    }

    if (value.NODE_ENV === 'production') {
      if (!value.PUBLIC_BASE_URL.startsWith('https://')) {
        issue(['PUBLIC_BASE_URL'], 'must use https in production');
      }
      if (value.ADMIN_EMAILS.length === 0) {
        issue(['ADMIN_EMAILS'], 'must contain at least one administrator email in production');
      }
      if (!ossConfigured) {
        issue(['ALIYUN_OSS_ENDPOINT'], 'OSS configuration is required in production');
      }
      if (!smtpConfigured) {
        issue(['ALIYUN_SMTP_HOST'], 'SMTP configuration is required in production');
      }
      if (!primaryConfigured || !value.AI_PRIMARY_API_KEY) {
        issue(['AI_PRIMARY_API_KEY'], 'primary AI configuration is required in production');
      }
      if (!embeddingConfigured || !value.AI_EMBEDDING_API_KEY) {
        issue(['AI_EMBEDDING_API_KEY'], 'embedding AI configuration is required in production');
      }
      if (new URL(value.DATABASE_URL).password.length < 16) {
        issue(
          ['DATABASE_URL'],
          'must use a strong password of at least 16 characters in production',
        );
      }
      const redisPassword = new URL(value.REDIS_URL).password;
      if (redisPassword.length < 16) {
        issue(['REDIS_URL'], 'must use a strong password of at least 16 characters in production');
      }
    }
  });

/** Validated server configuration after applying defaults and cross-field rules. */
export type ServerConfig = {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  publicBaseUrl: string;
  appName: string;
  adminEmails: string[];
  authAllowedEmails: string[];
  databaseUrl: string;
  redisUrl: string;
  sessionSecret: string;
  appEncryptionKey: string;
  appEncryptionKeyId: string;
  appEncryptionPreviousKeys: Map<string, string>;
  oss: {
    region: string;
    endpoint: string | undefined;
    bucket: string | undefined;
    accessKeyId: string | undefined;
    accessKeySecret: string | undefined;
    prefix: string;
    configured: boolean;
  };
  smtp: {
    host: string | undefined;
    port: number;
    secure: boolean;
    user: string | undefined;
    password: string | undefined;
    mailFrom: string | undefined;
    configured: boolean;
  };
  ai: {
    primary: {
      provider: string | undefined;
      baseUrl: string | undefined;
      chatModel: string | undefined;
      apiKey: string | undefined;
    };
    embedding: {
      provider: string | undefined;
      baseUrl: string | undefined;
      model: string | undefined;
      apiKey: string | undefined;
      dimension: typeof EMBEDDING_DIMENSION;
    };
    fallback: {
      enabled: boolean;
      provider: string | undefined;
      baseUrl: string | undefined;
      chatModel: string | undefined;
      apiKey: string | undefined;
      maxCompletionTokens: number;
    };
  };
  rag: {
    chunkSize: number;
    chunkOverlap: number;
    embeddingBatchSize: number;
    topK: number;
    similarityThreshold: number;
    hybridKeywordWeight: number;
    hybridVectorWeight: number;
    rerankEnabled: boolean;
    rerankThreshold: number;
    rerankTimeoutMs: number;
    rerankCandidateLimit: number;
    queryRewriteEnabled: boolean;
    queryDecompositionEnabled: boolean;
    indexEnrichmentEnabled: boolean;
  };
  quota: {
    maxFileMb: number;
    maxImageMb: number;
    maxFilesPerImport: number;
    storageBytes: number;
    maxKbs: number;
    maxDocuments: number;
    maxMemories: number;
  };
  site: {
    logoUrl: string;
    faviconUrl: string;
  };
};

/** Safe configuration validation error that lists field names and reasons without values. */
export class ConfigValidationError extends Error {
  readonly issues: { path: string; message: string }[];

  constructor(issues: { path: string; message: string }[]) {
    super(
      `Invalid server configuration: ${issues
        .map((issue) => `${issue.path || '<root>'}: ${issue.message}`)
        .join('; ')}`,
    );
    this.name = 'ConfigValidationError';
    this.issues = issues;
  }
}

/**
 * Parse and validate environment variables according to the configuration standard.
 *
 * @param raw - Process environment or an explicit test fixture.
 * @returns Normalized server configuration with defaults applied.
 * @throws {ConfigValidationError} When any field or cross-field rule fails.
 */
export function parseServerEnv(raw: Record<string, string | undefined>): ServerConfig {
  const result = validatedBaseSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map((item) => ({
      path: item.path.join('.'),
      message: item.message,
    }));
    throw new ConfigValidationError(issues);
  }
  const value = result.data;
  const ossConfigured = Boolean(
    value.ALIYUN_OSS_ENDPOINT &&
    value.ALIYUN_OSS_BUCKET &&
    value.ALIYUN_OSS_ACCESS_KEY_ID &&
    value.ALIYUN_OSS_ACCESS_KEY_SECRET,
  );
  const smtpConfigured = Boolean(
    value.ALIYUN_SMTP_HOST &&
    value.ALIYUN_SMTP_USER &&
    value.ALIYUN_SMTP_PASSWORD &&
    value.MAIL_FROM,
  );

  return {
    nodeEnv: value.NODE_ENV,
    port: value.PORT,
    publicBaseUrl: value.PUBLIC_BASE_URL,
    appName: value.APP_NAME,
    adminEmails: value.ADMIN_EMAILS,
    authAllowedEmails: value.AUTH_ALLOWED_EMAILS,
    databaseUrl: value.DATABASE_URL,
    redisUrl: value.REDIS_URL,
    sessionSecret: value.SESSION_SECRET,
    appEncryptionKey: value.APP_ENCRYPTION_KEY,
    appEncryptionKeyId: value.APP_ENCRYPTION_KEY_ID,
    appEncryptionPreviousKeys: parsePreviousKeyRing(value.APP_ENCRYPTION_PREVIOUS_KEYS),
    oss: {
      region: value.ALIYUN_OSS_REGION,
      endpoint: value.ALIYUN_OSS_ENDPOINT,
      bucket: value.ALIYUN_OSS_BUCKET,
      accessKeyId: value.ALIYUN_OSS_ACCESS_KEY_ID,
      accessKeySecret: value.ALIYUN_OSS_ACCESS_KEY_SECRET,
      prefix: value.ALIYUN_OSS_PREFIX,
      configured: ossConfigured,
    },
    smtp: {
      host: value.ALIYUN_SMTP_HOST,
      port: value.ALIYUN_SMTP_PORT,
      secure: value.ALIYUN_SMTP_SECURE,
      user: value.ALIYUN_SMTP_USER,
      password: value.ALIYUN_SMTP_PASSWORD,
      mailFrom: value.MAIL_FROM,
      configured: smtpConfigured,
    },
    ai: {
      primary: {
        provider: value.AI_PRIMARY_PROVIDER,
        baseUrl: value.AI_PRIMARY_BASE_URL,
        chatModel: value.AI_PRIMARY_CHAT_MODEL,
        apiKey: value.AI_PRIMARY_API_KEY,
      },
      embedding: {
        provider: value.AI_EMBEDDING_PROVIDER,
        baseUrl: value.AI_EMBEDDING_BASE_URL,
        model: value.AI_EMBEDDING_MODEL,
        apiKey: value.AI_EMBEDDING_API_KEY,
        dimension: EMBEDDING_DIMENSION,
      },
      fallback: {
        enabled: value.AI_FALLBACK_ENABLED,
        provider: value.AI_FALLBACK_PROVIDER,
        baseUrl: value.AI_FALLBACK_BASE_URL,
        chatModel: value.AI_FALLBACK_CHAT_MODEL,
        apiKey: value.AI_FALLBACK_API_KEY,
        maxCompletionTokens: value.AI_FALLBACK_MAX_COMPLETION_TOKENS,
      },
    },
    rag: {
      chunkSize: value.RAG_CHUNK_SIZE,
      chunkOverlap: value.RAG_CHUNK_OVERLAP,
      embeddingBatchSize: value.RAG_EMBEDDING_BATCH_SIZE,
      topK: value.RAG_TOP_K,
      similarityThreshold: value.RAG_SIMILARITY_THRESHOLD,
      hybridKeywordWeight: value.RAG_HYBRID_KEYWORD_WEIGHT,
      hybridVectorWeight: value.RAG_HYBRID_VECTOR_WEIGHT,
      rerankEnabled: value.RAG_RERANK_ENABLED,
      rerankThreshold: value.RAG_RERANK_THRESHOLD,
      rerankTimeoutMs: value.RAG_RERANK_TIMEOUT_MS,
      rerankCandidateLimit: value.RAG_RERANK_CANDIDATE_LIMIT,
      queryRewriteEnabled: value.RAG_QUERY_REWRITE_ENABLED,
      queryDecompositionEnabled: value.RAG_QUERY_DECOMPOSITION_ENABLED,
      indexEnrichmentEnabled: value.RAG_INDEX_ENRICHMENT_ENABLED,
    },
    quota: {
      maxFileMb: value.QUOTA_MAX_FILE_MB,
      maxImageMb: value.QUOTA_MAX_IMAGE_MB,
      maxFilesPerImport: value.QUOTA_MAX_FILES_PER_IMPORT,
      storageBytes: value.QUOTA_STORAGE_BYTES,
      maxKbs: value.QUOTA_MAX_KBS,
      maxDocuments: value.QUOTA_MAX_DOCUMENTS,
      maxMemories: value.QUOTA_MAX_MEMORIES,
    },
    site: {
      logoUrl: value.SITE_LOGO_URL,
      faviconUrl: value.SITE_FAVICON_URL,
    },
  };
}

/** Fixed embedding dimension required by the pgvector `halfvec(2048)` index. */
export const embeddingDimension = EMBEDDING_DIMENSION;
