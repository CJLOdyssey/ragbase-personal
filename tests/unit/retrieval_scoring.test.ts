import { describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import {
  extractKeywordTerms,
  fuseScores,
  keywordCoverage,
  rankRetrievalCandidates,
} from '@/lib/retrieval/scoring';
import { parseRetrievalLogListQuery, parseSearchRequest } from '@/lib/retrieval/validation';

describe('retrieval keyword extraction and coverage', () => {
  it('extracts lower-cased latin words and overlapping CJK bigrams once', () => {
    expect(extractKeywordTerms('  RagBase 混合检索 RAGBASE! ')).toEqual([
      'ragbase',
      '混合',
      '合检',
      '检索',
    ]);
    expect(extractKeywordTerms('检')).toEqual(['检']);
    expect(extractKeywordTerms('---')).toEqual([]);
  });

  it('caps long CJK queries at the deterministic keyword-term limit', () => {
    const terms = extractKeywordTerms('混'.repeat(100));
    expect(terms).toHaveLength(1);
    const mixed = extractKeywordTerms(
      '混合检索混合检索混合检索混合检索混合检索混合检索混合检索混合检索混合检索',
    );
    expect(mixed.length).toBeLessThanOrEqual(32);
    expect(new Set(mixed).size).toBe(mixed.length);
  });

  it('computes distinct term coverage over normalized chunk text', () => {
    const terms = extractKeywordTerms('ragbase 混合检索');
    expect(keywordCoverage('RagBase 混合检索指南', terms)).toBe(1);
    expect(keywordCoverage('仅支持混合能力', terms)).toBe(0.25);
    expect(keywordCoverage('完全无关内容', terms)).toBe(0);
    expect(keywordCoverage('任意', [])).toBe(0);
  });
});

describe('retrieval score fusion and ranking', () => {
  it('uses configured relative weights and clamps component scores', () => {
    expect(
      fuseScores({
        keywordScore: 0.6,
        vectorScore: 0.8,
        keywordWeight: 0.35,
        vectorWeight: 0.65,
      }),
    ).toBeCloseTo(0.73, 10);
    expect(
      fuseScores({
        keywordScore: 0.4,
        vectorScore: 0.8,
        keywordWeight: 1,
        vectorWeight: 3,
      }),
    ).toBeCloseTo(0.7, 10);
    expect(
      fuseScores({
        keywordScore: 9,
        vectorScore: -2,
        keywordWeight: 0.35,
        vectorWeight: 0.65,
      }),
    ).toBeCloseTo(0.35, 10);
    expect(
      fuseScores({
        keywordScore: 0.4,
        vectorScore: 0.8,
        keywordWeight: 0,
        vectorWeight: 0,
      }),
    ).toBeCloseTo(0.6, 10);
  });

  it('filters inclusively by mode-specific score, sorts deterministically and truncates TopK', () => {
    const candidates = [
      { chunkId: 'c-high-kw', chunkIndex: 3, keywordScore: 1, vectorScore: 0 },
      { chunkId: 'c-mid-kw', chunkIndex: 2, keywordScore: 0.5, vectorScore: 0.5 },
      { chunkId: 'c-vector', chunkIndex: 4, keywordScore: 0.2, vectorScore: 0.7 },
      { chunkId: 'c-low', chunkIndex: 1, keywordScore: 0.1, vectorScore: 0.1 },
    ];
    const originalOrder = candidates.map((item) => item.chunkId);

    // c-vector: .35*.2 + .65*.7 = .525; c-mid-kw: .5 (inclusive threshold).
    const hybrid = rankRetrievalCandidates(candidates, {
      mode: 'hybrid',
      topK: 2,
      threshold: 0.5,
      keywordWeight: 0.35,
      vectorWeight: 0.65,
    });
    expect(hybrid.map((item) => item.candidate.chunkId)).toEqual(['c-vector', 'c-mid-kw']);
    expect(hybrid[0]?.score).toBeCloseTo(0.525, 10);
    expect(hybrid[1]?.score).toBeCloseTo(0.5, 10);

    const keywordOnly = rankRetrievalCandidates(candidates, {
      mode: 'keyword',
      topK: 5,
      threshold: 0.9,
    });
    expect(keywordOnly.map((item) => item.candidate.chunkId)).toEqual(['c-high-kw']);

    const vectorOnly = rankRetrievalCandidates(candidates, {
      mode: 'vector',
      topK: 5,
      threshold: 0.6,
      keywordWeight: 0.35,
      vectorWeight: 0.65,
    });
    expect(vectorOnly.map((item) => item.candidate.chunkId)).toEqual(['c-vector']);

    const none = rankRetrievalCandidates(candidates, {
      mode: 'hybrid',
      topK: 5,
      threshold: 0.99,
      keywordWeight: 0.35,
      vectorWeight: 0.65,
    });
    expect(none).toEqual([]);
    expect(candidates.map((item) => item.chunkId)).toEqual(originalOrder);
  });

  it('breaks equal fused scores by keyword score, vector score, chunk index and chunk id', () => {
    const ranked = rankRetrievalCandidates(
      [
        { chunkId: 'b', chunkIndex: 2, keywordScore: 0.5, vectorScore: 0.5 },
        { chunkId: 'a', chunkIndex: 2, keywordScore: 0.5, vectorScore: 0.5 },
        { chunkId: 'z-index', chunkIndex: 1, keywordScore: 0.5, vectorScore: 0.5 },
        { chunkId: 'kw', chunkIndex: 9, keywordScore: 0.7, vectorScore: 0.5 },
        { chunkId: 'vec', chunkIndex: 9, keywordScore: 0.5, vectorScore: 0.7 },
      ],
      {
        mode: 'hybrid',
        topK: 10,
        threshold: 0,
        keywordWeight: 1,
        vectorWeight: 1,
      },
    );
    expect(ranked.map((item) => item.candidate.chunkId)).toEqual([
      'kw',
      'vec',
      'z-index',
      'a',
      'b',
    ]);
  });
});

describe('retrieval request validation', () => {
  it('applies configured defaults and trims the query', () => {
    expect(parseSearchRequest({ query: '  混合检索  ' }, { topK: 5, threshold: 0.35 })).toEqual({
      query: '混合检索',
      top_k: 5,
      threshold: 0.35,
      search_mode: 'hybrid',
    });
    expect(
      parseSearchRequest(
        { query: 'test', top_k: 20, threshold: 0.12346, search_mode: 'vector' },
        { topK: 5, threshold: 0.35 },
      ),
    ).toEqual({
      query: 'test',
      top_k: 20,
      threshold: 0.1235,
      search_mode: 'vector',
    });
  });

  it('parses the 11 request-scoped search-test form fields over configured defaults', () => {
    const rerankId = '11111111-1111-4111-8111-111111111111';
    const extensionId = '22222222-2222-4222-8222-222222222222';
    expect(
      parseSearchRequest(
        {
          query: '  混合检索  ',
          searchMode: 'local',
          embeddingWeight: 0.4,
          usingReRank: true,
          rerankModelId: rerankId.toUpperCase(),
          rerankWeight: 0.8,
          rerankCandidateNum: 30,
          similarity: 0.45678,
          limit: 3200,
          usingExtensionQuery: true,
          extensionModelId: extensionId,
          extensionBg: '  当前对话关于报销制度  ',
        },
        { topK: 5, threshold: 0.35, searchMode: 'hybrid' },
      ),
    ).toEqual({
      query: '混合检索',
      top_k: 5,
      threshold: 0.4568,
      search_mode: 'keyword',
      embedding_weight: 0.4,
      using_rerank: true,
      rerank_model_id: rerankId,
      rerank_weight: 0.8,
      rerank_candidate_num: 30,
      limit: 3200,
      using_extension_query: true,
      extension_model_id: extensionId,
      extension_bg: '当前对话关于报销制度',
    });
    expect(
      parseSearchRequest(
        {
          query: 'x',
          searchMode: 'embedding',
          rerankModelId: null,
          extensionModelId: null,
          threshold: 0.99,
          search_mode: 'keyword',
        },
        { topK: 5, threshold: 0.35 },
      ),
    ).toMatchObject({
      search_mode: 'vector',
      threshold: 0.99,
      rerank_model_id: null,
      extension_model_id: null,
    });
    expect(
      parseSearchRequest({ query: 'x', limit: 100, similarity: 0 }, { topK: 5, threshold: 0.35 }),
    ).toMatchObject({ limit: 100, threshold: 0 });
  });

  it.each([
    ['unknown field', { query: 'x', extra: true }, ''],
    ['empty query', { query: '   ' }, 'query'],
    ['overlong query', { query: '长'.repeat(4001) }, 'query'],
    ['top_k zero', { query: 'x', top_k: 0 }, 'top_k'],
    ['top_k too high', { query: 'x', top_k: 21 }, 'top_k'],
    ['top_k fractional', { query: 'x', top_k: 1.5 }, 'top_k'],
    ['threshold negative', { query: 'x', threshold: -0.1 }, 'threshold'],
    ['threshold above one', { query: 'x', threshold: 1.1 }, 'threshold'],
    ['invalid mode', { query: 'x', search_mode: 'semantic' }, 'search_mode'],
    ['invalid form mode', { query: 'x', searchMode: 'hybrid' }, 'searchMode'],
    ['embeddingWeight low', { query: 'x', embeddingWeight: 0.05 }, 'embeddingWeight'],
    ['embeddingWeight high', { query: 'x', embeddingWeight: 1 }, 'embeddingWeight'],
    ['usingReRank string', { query: 'x', usingReRank: 'true' }, 'usingReRank'],
    ['rerankModelId invalid', { query: 'x', rerankModelId: 'bad' }, 'rerankModelId'],
    ['rerankWeight low', { query: 'x', rerankWeight: 0.05 }, 'rerankWeight'],
    ['rerankWeight high', { query: 'x', rerankWeight: 1.1 }, 'rerankWeight'],
    ['rerankCandidateNum low', { query: 'x', rerankCandidateNum: 5 }, 'rerankCandidateNum'],
    [
      'rerankCandidateNum fractional',
      { query: 'x', rerankCandidateNum: 10.5 },
      'rerankCandidateNum',
    ],
    ['similarity high', { query: 'x', similarity: 1.1 }, 'similarity'],
    ['limit low', { query: 'x', limit: 50 }, 'limit'],
    ['limit high', { query: 'x', limit: 20001 }, 'limit'],
    [
      'usingExtensionQuery string',
      { query: 'x', usingExtensionQuery: 'yes' },
      'usingExtensionQuery',
    ],
    ['extensionModelId invalid', { query: 'x', extensionModelId: 'bad' }, 'extensionModelId'],
    ['extensionBg overlong', { query: 'x', extensionBg: '长'.repeat(2001) }, 'extensionBg'],
  ])('rejects %s with stable validation details', (_label, raw, field) => {
    try {
      parseSearchRequest(raw, { topK: 5, threshold: 0.35 });
      throw new Error('expected validation error');
    } catch (error) {
      expect(error).toBeInstanceOf(AppError);
      const appError = error as AppError;
      expect(appError.code).toBe('VALIDATION_FAILED');
      expect(appError.status).toBe(400);
      const issues = (appError.details?.issues ?? []) as Array<{ field: string }>;
      expect(issues.some((issue) => issue.field === field)).toBe(true);
    }
  });

  it('parses retrieval log pagination with default 20 and maximum 100', () => {
    expect(parseRetrievalLogListQuery(new URL('http://localhost/retrieval-logs'))).toEqual({
      page: 1,
      page_size: 20,
      kb_id: null,
    });
    const kbId = '00000000-0000-4000-8000-000000000201';
    expect(
      parseRetrievalLogListQuery(
        new URL(`http://localhost/retrieval-logs?page=2&page_size=100&kb_id=${kbId}`),
      ),
    ).toEqual({ page: 2, page_size: 100, kb_id: kbId });
    for (const search of [
      'page=0',
      'page=abc',
      'page_size=101',
      'page_size=1.5',
      'kb_id=not-a-uuid',
    ]) {
      expect(() =>
        parseRetrievalLogListQuery(new URL(`http://localhost/retrieval-logs?${search}`)),
      ).toThrowError(expect.objectContaining({ code: 'VALIDATION_FAILED', status: 400 }));
    }
  });
});
