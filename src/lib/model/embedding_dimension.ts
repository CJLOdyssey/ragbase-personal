/**
 * Embedding dimension configuration, probing and storage helpers.
 *
 * The database keeps a 2048-dim `halfvec` column for the HNSW index (legacy
 * models and zero-regression path). Embeddings of any other dimension are
 * stored in the variable-dimension `embedding_flex` (`vector`) column together
 * with `embedding_dimension`. Providers that reject the `dimensions` request
 * field never receive it.
 */

/** Legacy default for models created before per-model dimension config existed. */
export const DEFAULT_EMBEDDING_DIMENSION = 2048;
/** pgvector `vector` without typmod supports up to 16000 dimensions. */
export const MAX_EMBEDDING_DIMENSION = 16000;
/** Width of the indexed `chunks.embedding halfvec(2048)` column. */
export const EMBEDDING_STORAGE_DIMENSION = 2048;

export interface EmbeddingModelConfig {
  embedding_dimension?: number | null;
  embedding_dimensions_supported?: boolean | null;
}

export interface ResolvedEmbeddingRequestConfig {
  /** Value sent as `dimensions`; null means the request omits the field. */
  requestDimensions: number | null;
  /** Expected response dimension; null means auto-detect from the response. */
  expectedDimension: number | null;
}

/**
 * Resolves how one embedding model should be called.
 *
 * - explicit dimension + supported (default): send `dimensions: N`, validate N
 * - explicit dimension + unsupported: omit `dimensions`, still validate N
 * - no dimension + unsupported: omit `dimensions`, auto-detect from response
 * - no dimension + supported/unknown: legacy 2048 default for compatibility
 */
export function resolveEmbeddingRequestConfig(
  model: EmbeddingModelConfig,
): ResolvedEmbeddingRequestConfig {
  const configured =
    typeof model.embedding_dimension === 'number' ? model.embedding_dimension : null;
  const supports = model.embedding_dimensions_supported;
  if (configured !== null) {
    return {
      requestDimensions: supports === false ? null : configured,
      expectedDimension: configured,
    };
  }
  if (supports === false) {
    return { requestDimensions: null, expectedDimension: null };
  }
  return {
    requestDimensions: DEFAULT_EMBEDDING_DIMENSION,
    expectedDimension: DEFAULT_EMBEDDING_DIMENSION,
  };
}

export function isValidEmbeddingVector(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= MAX_EMBEDDING_DIMENSION &&
    value.every((item) => typeof item === 'number' && Number.isFinite(item))
  );
}

export function embeddingDimensionOf(vector: readonly number[]): number {
  return vector.length;
}

/** Formats a vector literal for pgvector casts (`$1::vector` / `$1::halfvec(2048)`). */
export function formatVectorLiteral(vector: readonly number[]): string {
  return `[${vector.map((value) => value.toFixed(8)).join(',')}]`;
}

export interface StoredEmbeddingColumns {
  embedding: number[] | null;
  embeddingFlex: number[] | null;
  embeddingDimension: number;
}

/**
 * Chooses the storage column for a vector based on its actual dimension.
 * Dimension 2048 uses the indexed halfvec column; every other dimension uses
 * the variable-dimension `embedding_flex` column.
 */
export function toStoredEmbedding(vector: readonly number[]): StoredEmbeddingColumns {
  if (!isValidEmbeddingVector(vector)) {
    throw new Error('Invalid embedding vector');
  }
  const dimension = vector.length;
  if (dimension === EMBEDDING_STORAGE_DIMENSION) {
    return { embedding: [...vector], embeddingFlex: null, embeddingDimension: dimension };
  }
  return { embedding: null, embeddingFlex: [...vector], embeddingDimension: dimension };
}
