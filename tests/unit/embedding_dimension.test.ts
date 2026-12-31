import { describe, expect, it } from 'vitest';
import {
  DEFAULT_EMBEDDING_DIMENSION,
  formatVectorLiteral,
  isValidEmbeddingVector,
  resolveEmbeddingRequestConfig,
  toStoredEmbedding,
} from '@/lib/model/embedding_dimension';

describe('embedding dimension helpers', () => {
  it('keeps legacy default 2048 when no per-model config exists', () => {
    expect(resolveEmbeddingRequestConfig({})).toEqual({
      requestDimensions: DEFAULT_EMBEDDING_DIMENSION,
      expectedDimension: DEFAULT_EMBEDDING_DIMENSION,
    });
  });

  it('sends configured dimensions only when supported and always validates configured dimension', () => {
    expect(
      resolveEmbeddingRequestConfig({
        embedding_dimension: 1536,
        embedding_dimensions_supported: true,
      }),
    ).toEqual({ requestDimensions: 1536, expectedDimension: 1536 });
    expect(
      resolveEmbeddingRequestConfig({
        embedding_dimension: 1024,
        embedding_dimensions_supported: false,
      }),
    ).toEqual({ requestDimensions: null, expectedDimension: 1024 });
  });

  it('auto-probes when the provider does not support dimensions and no dimension is configured', () => {
    expect(resolveEmbeddingRequestConfig({ embedding_dimensions_supported: false })).toEqual({
      requestDimensions: null,
      expectedDimension: null,
    });
  });

  it('routes 2048-dimension vectors to the indexed halfvec column and others to the flexible column', () => {
    const legacy = toStoredEmbedding(Array.from({ length: 2048 }, () => 0.1));
    expect(legacy.embeddingDimension).toBe(2048);
    expect(legacy.embedding).toHaveLength(2048);
    expect(legacy.embeddingFlex).toBeNull();

    const flex = toStoredEmbedding([0.1, 0.2, 0.3]);
    expect(flex.embeddingDimension).toBe(3);
    expect(flex.embedding).toBeNull();
    expect(flex.embeddingFlex).toEqual([0.1, 0.2, 0.3]);
    expect(() => toStoredEmbedding([])).toThrow('Invalid embedding vector');
  });

  it('validates vector bounds and formats pgvector literals', () => {
    expect(isValidEmbeddingVector([1, 2, Number.NaN])).toBe(false);
    expect(isValidEmbeddingVector(Array.from({ length: 16001 }, () => 0))).toBe(false);
    expect(formatVectorLiteral([0.5, 1])).toBe('[0.50000000,1.00000000]');
  });
});
