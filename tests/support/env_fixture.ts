export const TEST_DB_PASSWORD = 'synthetic_db_password_123';
export const TEST_REDIS_PASSWORD = 'synthetic_redis_password_123';
export const TEST_ENCRYPTION_KEY = Buffer.from('0123456789abcdef0123456789abcdef', 'utf8').toString(
  'base64',
);
export const TEST_SESSION_SECRET = 'synthetic_session_secret_for_tests_only_1234567890';

export type EnvFixture = Record<string, string | undefined>;

/** Minimal valid development environment using synthetic non-production values. */
export function makeValidDevEnv(overrides: EnvFixture = {}): EnvFixture {
  return {
    NODE_ENV: 'development',
    PORT: '3000',
    PUBLIC_BASE_URL: 'http://localhost:3000',
    APP_NAME: '个人知识库',
    DATABASE_URL: `postgresql://ragbase:${TEST_DB_PASSWORD}@127.0.0.1:5432/ragbase`,
    REDIS_URL: `redis://:${TEST_REDIS_PASSWORD}@127.0.0.1:6379/0`,
    SESSION_SECRET: TEST_SESSION_SECRET,
    APP_ENCRYPTION_KEY: TEST_ENCRYPTION_KEY,
    ...overrides,
  };
}

/** Complete valid production environment using synthetic values only. */
export function makeValidProdEnv(overrides: EnvFixture = {}): EnvFixture {
  return {
    ...makeValidDevEnv({
      NODE_ENV: 'production',
      PUBLIC_BASE_URL: 'https://kb.example.test',
      ADMIN_EMAILS: 'admin@example.test, owner@example.test',
      DATABASE_URL: 'postgresql://ragbase:db_prod_synthetic_password@10.0.0.10:5432/ragbase',
      REDIS_URL: 'redis://:redis_prod_synthetic_pw@10.0.0.11:6379/0',
      ALIYUN_OSS_REGION: 'cn-guangzhou',
      ALIYUN_OSS_ENDPOINT: 'https://oss-cn-guangzhou.aliyuncs.com',
      ALIYUN_OSS_BUCKET: 'ragbase-synthetic-bucket',
      ALIYUN_OSS_ACCESS_KEY_ID: 'synthetic_access_key_id',
      ALIYUN_OSS_ACCESS_KEY_SECRET: 'synthetic_access_key_secret',
      ALIYUN_OSS_PREFIX: 'ragbase/',
      ALIYUN_SMTP_HOST: 'smtp.example.test',
      ALIYUN_SMTP_PORT: '465',
      ALIYUN_SMTP_SECURE: 'true',
      ALIYUN_SMTP_USER: 'smtp-user@example.test',
      ALIYUN_SMTP_PASSWORD: 'synthetic_smtp_password',
      MAIL_FROM: 'no-reply@example.test',
      AI_PRIMARY_PROVIDER: 'amd',
      AI_PRIMARY_BASE_URL: 'https://ai.example.test/v1',
      AI_PRIMARY_CHAT_MODEL: 'synthetic-chat-model',
      AI_PRIMARY_API_KEY: 'synthetic_primary_api_key',
      AI_EMBEDDING_PROVIDER: 'amd',
      AI_EMBEDDING_BASE_URL: 'https://ai.example.test/v1',
      AI_EMBEDDING_MODEL: 'synthetic-embedding-model',
      AI_EMBEDDING_API_KEY: 'synthetic_primary_api_key',
      AI_EMBEDDING_DIMENSION: '2048',
      AI_FALLBACK_ENABLED: 'false',
    }),
    ...overrides,
  };
}

const AI_PRESET_ENV_KEYS = [
  'AI_PRIMARY_PROVIDER',
  'AI_PRIMARY_BASE_URL',
  'AI_PRIMARY_CHAT_MODEL',
  'AI_PRIMARY_API_KEY',
  'AI_EMBEDDING_PROVIDER',
  'AI_EMBEDDING_BASE_URL',
  'AI_EMBEDDING_MODEL',
  'AI_EMBEDDING_API_KEY',
  'AI_FALLBACK_PROVIDER',
  'AI_FALLBACK_BASE_URL',
  'AI_FALLBACK_CHAT_MODEL',
  'AI_FALLBACK_API_KEY',
] as const;

/** Clears AI preset env so integration tests remain independent from local `.env.local` credentials. */
export function clearAiPresetEnvForTests(): void {
  for (const key of AI_PRESET_ENV_KEYS) {
    delete process.env[key];
  }
  process.env.AI_FALLBACK_ENABLED = 'false';
  process.env.AI_EMBEDDING_DIMENSION = '2048';
}
