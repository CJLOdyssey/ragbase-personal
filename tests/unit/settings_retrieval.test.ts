import { describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import {
  parseUpdateRetrievalSettingsBody,
  resolveRetrievalDefaults,
  RETRIEVAL_SETTINGS_FIELDS,
} from '@/lib/settings/retrieval';

const RAG_DEFAULTS = {
  hybridVectorWeight: 0.65,
  rerankEnabled: false,
  rerankCandidateLimit: 20,
  similarityThreshold: 0.35,
  queryRewriteEnabled: true,
};

function captureError(action: () => unknown): AppError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return error as AppError;
  }
  throw new Error('Expected action to throw AppError');
}

describe('application-level retrieval settings defaults', () => {
  it('falls back to config.rag with all 11 FastGPT fields and fixed defaults', () => {
    expect(RETRIEVAL_SETTINGS_FIELDS).toEqual([
      'searchMode',
      'embeddingWeight',
      'usingReRank',
      'rerankModelId',
      'rerankWeight',
      'rerankCandidateNum',
      'similarity',
      'limit',
      'usingExtensionQuery',
      'extensionModelId',
      'extensionBg',
    ]);
    expect(resolveRetrievalDefaults(RAG_DEFAULTS)).toEqual({
      searchMode: 'mixed',
      embeddingWeight: 0.65,
      usingReRank: false,
      rerankModelId: null,
      rerankWeight: 1,
      rerankCandidateNum: 20,
      similarity: 0.35,
      limit: 5000,
      usingExtensionQuery: true,
      extensionModelId: null,
      extensionBg: '',
    });
  });

  it('tracks config.rag overrides and clamps values into contract ranges', () => {
    const resolved = resolveRetrievalDefaults({
      hybridVectorWeight: 0.99,
      rerankEnabled: true,
      rerankCandidateLimit: 3,
      similarityThreshold: 0.5,
      queryRewriteEnabled: false,
    });
    expect(resolved).toMatchObject({
      embeddingWeight: 0.9,
      usingReRank: true,
      rerankCandidateNum: 10,
      similarity: 0.5,
      usingExtensionQuery: false,
    });
  });
});

describe('PATCH retrieval settings body validation', () => {
  it('accepts a full valid payload, null model ids and trims extensionBg', () => {
    const modelId = '11111111-1111-4111-8111-111111111111';
    const queryId = '22222222-2222-4222-8222-222222222222';
    const parsed = parseUpdateRetrievalSettingsBody({
      searchMode: 'embedding',
      embeddingWeight: 0.4,
      usingReRank: true,
      rerankModelId: modelId,
      rerankWeight: 0.5,
      rerankCandidateNum: 100,
      similarity: 0.7,
      limit: 20000,
      usingExtensionQuery: false,
      extensionModelId: queryId,
      extensionBg: '  背景说明  ',
    });
    expect(parsed).toEqual({
      searchMode: 'embedding',
      embeddingWeight: 0.4,
      usingReRank: true,
      rerankModelId: modelId,
      rerankWeight: 0.5,
      rerankCandidateNum: 100,
      similarity: 0.7,
      limit: 20000,
      usingExtensionQuery: false,
      extensionModelId: queryId,
      extensionBg: '背景说明',
    });
    expect(
      parseUpdateRetrievalSettingsBody({ rerankModelId: null, extensionModelId: null }),
    ).toEqual({
      rerankModelId: null,
      extensionModelId: null,
    });
  });

  it('rejects non-object, empty and unknown fields as VALIDATION_FAILED', () => {
    expect(captureError(() => parseUpdateRetrievalSettingsBody(null)).code).toBe(
      'VALIDATION_FAILED',
    );
    expect(captureError(() => parseUpdateRetrievalSettingsBody([])).code).toBe('VALIDATION_FAILED');
    expect(captureError(() => parseUpdateRetrievalSettingsBody({})).code).toBe('VALIDATION_FAILED');
    const unknown = captureError(() =>
      parseUpdateRetrievalSettingsBody({ searchMode: 'mixed', extra: true }),
    );
    expect(unknown.code).toBe('VALIDATION_FAILED');
    expect(unknown.details).toMatchObject({
      issues: [{ field: 'extra', message: '不允许的字段' }],
    });
  });

  it.each([
    ['searchMode', 'semantic'],
    ['embeddingWeight', 0.05],
    ['embeddingWeight', 0.95],
    ['usingReRank', 'yes'],
    ['rerankModelId', 'not-a-uuid'],
    ['rerankWeight', 0.05],
    ['rerankWeight', 1.1],
    ['rerankCandidateNum', 9],
    ['rerankCandidateNum', 101],
    ['rerankCandidateNum', 10.5],
    ['similarity', -0.1],
    ['similarity', 1.1],
    ['limit', 99],
    ['limit', 20001],
    ['limit', 500.5],
    ['usingExtensionQuery', 1],
    ['extensionModelId', 'bad'],
    ['extensionBg', '字'.repeat(2001)],
  ])('rejects invalid %s value', (field, value) => {
    const error = captureError(() => parseUpdateRetrievalSettingsBody({ [field]: value }));
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.details).toMatchObject({ issues: [{ field }] });
  });
});
