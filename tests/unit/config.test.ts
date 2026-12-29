import { describe, expect, it } from 'vitest';
import { ConfigValidationError, parseServerEnv, type ServerConfig } from '@/lib/config/schema';
import {
  makeValidDevEnv,
  makeValidProdEnv,
  TEST_DB_PASSWORD,
  TEST_REDIS_PASSWORD,
} from '../support/env_fixture';

function expectConfigError(env: Record<string, string | undefined>): ConfigValidationError {
  try {
    parseServerEnv(env);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigValidationError);
    return error as ConfigValidationError;
  }
  throw new Error('Expected configuration validation to fail');
}

describe('server configuration', () => {
  it('applies documented defaults for a minimal development environment', () => {
    const config = parseServerEnv(makeValidDevEnv());

    expect(config.nodeEnv).toBe('development');
    expect(config.port).toBe(3000);
    expect(config.adminEmails).toEqual([]);
    expect(config.authAllowedEmails).toEqual([]);
    expect(config.oss.configured).toBe(false);
    expect(config.smtp.configured).toBe(false);
    expect(config.ai.embedding.dimension).toBe(2048);
    expect(config.rag).toEqual({
      chunkSize: 1000,
      chunkOverlap: 64,
      embeddingBatchSize: 16,
      topK: 5,
      similarityThreshold: 0.35,
      hybridKeywordWeight: 0.35,
      hybridVectorWeight: 0.65,
      rerankEnabled: false,
      rerankThreshold: 0.8,
      rerankTimeoutMs: 5000,
      rerankCandidateLimit: 20,
      queryRewriteEnabled: true,
      queryDecompositionEnabled: true,
      indexEnrichmentEnabled: true,
    });
    expect(config.quota).toEqual({
      maxFileMb: 20,
      maxImageMb: 10,
      maxFilesPerImport: 5,
      storageBytes: 1073741824,
      maxKbs: 50,
      maxDocuments: 2000,
      maxMemories: 200,
    });
    expect(config.site.faviconUrl).toBe('/assets/logo/default_favicon.svg');
  });

  it('accepts a complete production configuration and normalizes administrator emails', () => {
    const config: ServerConfig = parseServerEnv(makeValidProdEnv());

    expect(config.nodeEnv).toBe('production');
    expect(config.publicBaseUrl).toBe('https://kb.example.test');
    expect(config.adminEmails).toEqual(['admin@example.test', 'owner@example.test']);
    expect(config.authAllowedEmails).toEqual([]);
    expect(config.oss.configured).toBe(true);
    expect(config.smtp.configured).toBe(true);
    expect(config.ai.primary.chatModel).toBe('synthetic-chat-model');
  });

  it('normalizes the optional login email allowlist and rejects invalid entries', () => {
    const config = parseServerEnv(
      makeValidProdEnv({ AUTH_ALLOWED_EMAILS: ' Owner@Example.TEST, owner@example.test ' }),
    );
    expect(config.authAllowedEmails).toEqual(['owner@example.test']);

    const error = expectConfigError(makeValidProdEnv({ AUTH_ALLOWED_EMAILS: 'not-an-email' }));
    expect(error.message).toContain('AUTH_ALLOWED_EMAILS');
  });

  it('rejects missing secrets without echoing their values', () => {
    const env = makeValidDevEnv({
      SESSION_SECRET: 'too-short-secret-value',
      DATABASE_URL: `postgresql://ragbase:${TEST_DB_PASSWORD}@127.0.0.1:5432/ragbase`,
    });

    const error = expectConfigError(env);
    expect(error.message).toContain('SESSION_SECRET');
    expect(error.message).not.toContain('too-short-secret-value');
    expect(error.message).not.toContain(TEST_DB_PASSWORD);
    expect(error.message).not.toContain(TEST_REDIS_PASSWORD);
  });

  it('rejects placeholder secrets and malformed encryption keys', () => {
    const placeholderError = expectConfigError(
      makeValidDevEnv({ APP_ENCRYPTION_KEY: 'replace_with_32_byte_base64_key' }),
    );
    expect(placeholderError.message).toContain('APP_ENCRYPTION_KEY');

    const malformedError = expectConfigError(
      makeValidDevEnv({ APP_ENCRYPTION_KEY: 'not-a-32-byte-key' }),
    );
    expect(malformedError.message).toContain('must be base64-encoded 32-byte key');
    expect(malformedError.message).not.toContain('not-a-32-byte-key');
  });

  it('fixes embedding dimension at 2048', () => {
    const error = expectConfigError(makeValidDevEnv({ AI_EMBEDDING_DIMENSION: '4096' }));

    expect(error.message).toContain('AI_EMBEDDING_DIMENSION');
    expect(error.message).toContain('must be 2048');
  });

  it('rejects partially configured OSS and SMTP groups', () => {
    const ossError = expectConfigError(
      makeValidDevEnv({ ALIYUN_OSS_BUCKET: 'synthetic-bucket-without-credentials' }),
    );
    expect(ossError.message).toContain('ALIYUN_OSS_ENDPOINT');

    const smtpError = expectConfigError(makeValidDevEnv({ ALIYUN_SMTP_HOST: 'smtp.example.test' }));
    expect(smtpError.message).toContain('ALIYUN_SMTP_HOST');
  });

  it('rejects invalid RAG cross-field relationships and validates rerank/rewrite knobs', () => {
    const overlapError = expectConfigError(
      makeValidDevEnv({ RAG_CHUNK_SIZE: '500', RAG_CHUNK_OVERLAP: '500' }),
    );
    expect(overlapError.message).toContain('RAG_CHUNK_OVERLAP');

    const weightError = expectConfigError(
      makeValidDevEnv({ RAG_HYBRID_KEYWORD_WEIGHT: '0.4', RAG_HYBRID_VECTOR_WEIGHT: '0.4' }),
    );
    expect(weightError.message).toContain('RAG_HYBRID_KEYWORD_WEIGHT');

    // 重排与改写可经评审开启；阈值/超时/候选数越界必须启动即拒绝
    const rerankConfig = parseServerEnv(
      makeValidDevEnv({
        RAG_RERANK_ENABLED: 'true',
        RAG_RERANK_THRESHOLD: '0.6',
        RAG_RERANK_TIMEOUT_MS: '2500',
        RAG_RERANK_CANDIDATE_LIMIT: '30',
        RAG_QUERY_REWRITE_ENABLED: 'false',
        RAG_QUERY_DECOMPOSITION_ENABLED: 'false',
      }),
    ).rag;
    expect(rerankConfig).toMatchObject({
      rerankEnabled: true,
      rerankThreshold: 0.6,
      rerankTimeoutMs: 2500,
      rerankCandidateLimit: 30,
      queryRewriteEnabled: false,
      queryDecompositionEnabled: false,
    });
    expect(expectConfigError(makeValidDevEnv({ RAG_RERANK_THRESHOLD: '1.5' })).message).toContain(
      'RAG_RERANK_THRESHOLD',
    );
    expect(expectConfigError(makeValidDevEnv({ RAG_RERANK_TIMEOUT_MS: '50' })).message).toContain(
      'RAG_RERANK_TIMEOUT_MS',
    );
    expect(
      expectConfigError(makeValidDevEnv({ RAG_RERANK_TIMEOUT_MS: '60001' })).message,
    ).toContain('RAG_RERANK_TIMEOUT_MS');
    expect(
      expectConfigError(makeValidDevEnv({ RAG_RERANK_CANDIDATE_LIMIT: '51' })).message,
    ).toContain('RAG_RERANK_CANDIDATE_LIMIT');
    expect(
      expectConfigError(makeValidDevEnv({ RAG_QUERY_REWRITE_ENABLED: 'yes' })).message,
    ).toContain('RAG_QUERY_REWRITE_ENABLED');

    expect(expectConfigError(makeValidDevEnv({ RAG_EMBEDDING_BATCH_SIZE: '0' })).message).toContain(
      'RAG_EMBEDDING_BATCH_SIZE',
    );
    expect(
      expectConfigError(makeValidDevEnv({ RAG_EMBEDDING_BATCH_SIZE: '65' })).message,
    ).toContain('RAG_EMBEDDING_BATCH_SIZE');
    expect(
      expectConfigError(makeValidDevEnv({ RAG_EMBEDDING_BATCH_SIZE: '2.5' })).message,
    ).toContain('RAG_EMBEDDING_BATCH_SIZE');
    expect(
      parseServerEnv(makeValidDevEnv({ RAG_EMBEDDING_BATCH_SIZE: '64' })).rag.embeddingBatchSize,
    ).toBe(64);
  });

  it('rejects invalid model preset providers and conflicting shared-endpoint keys', () => {
    const providerError = expectConfigError(
      makeValidDevEnv({ AI_PRIMARY_PROVIDER: 'bad provider!' }),
    );
    expect(providerError.message).toContain('AI_PRIMARY_PROVIDER');

    const sharedKeyError = expectConfigError(
      makeValidDevEnv({
        AI_PRIMARY_PROVIDER: 'amd',
        AI_PRIMARY_BASE_URL: 'https://ai.example.test/v1',
        AI_PRIMARY_CHAT_MODEL: 'synthetic-chat-model',
        AI_PRIMARY_API_KEY: 'synthetic_primary_api_key',
        AI_EMBEDDING_PROVIDER: 'amd',
        AI_EMBEDDING_BASE_URL: 'https://ai.example.test/v1/',
        AI_EMBEDDING_MODEL: 'synthetic-embedding-model',
        AI_EMBEDDING_API_KEY: 'synthetic_embedding_api_key',
      }),
    );
    expect(sharedKeyError.message).toContain('AI_EMBEDDING_API_KEY');
    expect(sharedKeyError.message).toContain('AI_PRIMARY_API_KEY');
    expect(sharedKeyError.message).not.toContain('synthetic_embedding_api_key');
    expect(sharedKeyError.message).not.toContain('synthetic_primary_api_key');
  });

  it('validates the long-term memory quota bounds', () => {
    expect(parseServerEnv(makeValidDevEnv({ QUOTA_MAX_MEMORIES: '5000' })).quota.maxMemories).toBe(
      5000,
    );
    expect(expectConfigError(makeValidDevEnv({ QUOTA_MAX_MEMORIES: '0' })).message).toContain(
      'QUOTA_MAX_MEMORIES',
    );
    expect(expectConfigError(makeValidDevEnv({ QUOTA_MAX_MEMORIES: '5001' })).message).toContain(
      'QUOTA_MAX_MEMORIES',
    );
  });

  it('rejects dangerous site URLs', () => {
    const error = expectConfigError(makeValidDevEnv({ SITE_LOGO_URL: 'javascript:alert(1)' }));
    expect(error.message).toContain('SITE_LOGO_URL');
  });

  it('enforces production-only security requirements', () => {
    const httpError = expectConfigError(
      makeValidProdEnv({ PUBLIC_BASE_URL: 'http://kb.example.test' }),
    );
    expect(httpError.message).toContain('PUBLIC_BASE_URL');

    const adminError = expectConfigError(makeValidProdEnv({ ADMIN_EMAILS: '' }));
    expect(adminError.message).toContain('ADMIN_EMAILS');

    const ossError = expectConfigError(
      makeValidProdEnv({
        ALIYUN_OSS_ENDPOINT: '',
        ALIYUN_OSS_BUCKET: '',
        ALIYUN_OSS_ACCESS_KEY_ID: '',
        ALIYUN_OSS_ACCESS_KEY_SECRET: '',
      }),
    );
    expect(ossError.message).toContain('ALIYUN_OSS_ENDPOINT');

    const passwordError = expectConfigError(
      makeValidProdEnv({ DATABASE_URL: 'postgresql://ragbase:short@10.0.0.10:5432/ragbase' }),
    );
    expect(passwordError.message).toContain('DATABASE_URL');

    const fallbackError = expectConfigError(
      makeValidProdEnv({ AI_FALLBACK_ENABLED: 'true', AI_FALLBACK_API_KEY: '' }),
    );
    expect(fallbackError.message).toContain('AI_FALLBACK_ENABLED');

    const missingSmtpError = expectConfigError(
      makeValidProdEnv({
        ALIYUN_SMTP_HOST: '',
        ALIYUN_SMTP_USER: '',
        ALIYUN_SMTP_PASSWORD: '',
        MAIL_FROM: '',
      }),
    );
    expect(missingSmtpError.message).toContain('SMTP configuration is required in production');
    expect(missingSmtpError.message).not.toContain('synthetic_smtp_password');
  });
});
