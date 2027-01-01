import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedModelConfig } from '@/lib/model/service';
import {
  applyRerankScores,
  parseRerankApiResults,
  RERANK_MAX_EXCERPT_CHARS,
  rerankCandidates,
  selectRankedWithRerank,
  type RerankCandidateInput,
} from '@/lib/retrieval/rerank';
import { rankRetrievalCandidates } from '@/lib/retrieval/scoring';

const mocks = vi.hoisted(() => ({
  resolveRerankModel: vi.fn(),
  recordUsageEvent: vi.fn(),
}));

vi.mock('@/lib/model/auto_select', () => ({
  resolveRerankModel: (...args: unknown[]) => mocks.resolveRerankModel(...args),
}));

vi.mock('@/lib/usage/record', () => ({
  recordUsageEvent: (...args: unknown[]) => mocks.recordUsageEvent(...args),
}));

const RERANK_MODEL: ResolvedModelConfig = {
  model_id: 'model-rerank-1',
  model_name: 'synthetic-rerank',
  model_type: 'rerank',
  embedding_dimension: null,
  embedding_dimensions_supported: null,
  capabilities: {},
  service_id: 'svc-rerank-1',
  provider_key: 'jina',
  display_name: 'Jina Rerank',
  base_url: 'https://rerank.example.test/v1',
  api_key: 'synthetic-rerank-key',
  api_keys: ['synthetic-rerank-key'],
  endpoint_id: 'endpoint-rerank-1',
  endpoint_type: 'openai-chat',
  request_timeout_seconds: null,
  stream_enabled: false,
  custom_headers: { 'X-Trace': 'rerank-test' },
};

const CANDIDATES: RerankCandidateInput[] = [
  {
    id: 1,
    chunkId: 'chunk-a',
    documentName: 'doc-a.md',
    chunkIndex: 0,
    text: '请假需提前三天申请。',
  },
  {
    id: 2,
    chunkId: 'chunk-b',
    documentName: 'doc-b.md',
    chunkIndex: 2,
    text: '报销单需部门负责人审批。',
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('rerank API 响应解析', () => {
  it('解析 0 起始 index 与 relevance_score，并夹紧到 [0,1]', () => {
    const parsed = parseRerankApiResults(
      {
        results: [
          { index: 0, relevance_score: 0.25 },
          { index: 1, relevance_score: 1.4 },
        ],
      },
      2,
    );
    expect(parsed?.get(0)).toBe(0.25);
    expect(parsed?.get(1)).toBe(1);
    const negative = parseRerankApiResults(
      {
        results: [
          { index: 0, relevance_score: -0.5 },
          { index: 1, relevance_score: 0.6 },
        ],
      },
      2,
    );
    expect(negative?.get(0)).toBe(0);
    expect(negative?.get(1)).toBeCloseTo(0.6);
  });

  it('拒绝缺失 results、非法条目、越界 index 与覆盖不足一半的响应', () => {
    expect(parseRerankApiResults(null, 2)).toBeNull();
    expect(parseRerankApiResults({}, 2)).toBeNull();
    expect(parseRerankApiResults({ results: [] }, 2)).toBeNull();
    expect(
      parseRerankApiResults({ results: [{ index: 0, relevance_score: '0.5' }] }, 2),
    ).toBeNull();
    expect(parseRerankApiResults({ results: [{ index: 2, relevance_score: 0.5 }] }, 2)).toBeNull();
    expect(
      parseRerankApiResults({ results: [{ index: 1.5, relevance_score: 0.5 }] }, 2),
    ).toBeNull();
    expect(
      parseRerankApiResults(
        {
          results: [
            { index: 0, relevance_score: 0.9 },
            { index: 1, relevance_score: Number.NaN },
          ],
        },
        2,
      ),
    ).toBeNull();
    expect(parseRerankApiResults({ results: [{ index: 0, relevance_score: 0.9 }] }, 4)).toBeNull();
  });
});

describe('重排结果排序与回落选择', () => {
  it('按重排分降序、同分按融合分，过滤阈值并截断 TopK', () => {
    const pool = rankRetrievalCandidates(
      [
        { chunkId: 'a', chunkIndex: 0, keywordScore: 0.4, vectorScore: 0.6 },
        { chunkId: 'b', chunkIndex: 1, keywordScore: 0.3, vectorScore: 0.5 },
        { chunkId: 'c', chunkIndex: 2, keywordScore: 0.2, vectorScore: 0.4 },
      ],
      { mode: 'hybrid', topK: 10, threshold: 0 },
    );
    const ranked = applyRerankScores(
      pool,
      new Map([
        ['a', 0.4],
        ['b', 0.9],
        ['c', 0.9],
      ]),
      {
        topK: 2,
        threshold: 0.5,
      },
    );
    expect(ranked.map((item) => item.candidate.chunkId)).toEqual(['b', 'c']);
    expect(ranked[0]?.score).toBe(0.9);
    expect(applyRerankScores(pool, new Map([['a', 0.4]]), { topK: 5, threshold: 0.5 })).toEqual([]);
  });

  it('rerankWeight 小于 1 时与融合分线性混合排序并输出混合分', () => {
    const pool = rankRetrievalCandidates(
      [
        { chunkId: 'a', chunkIndex: 0, keywordScore: 0.9, vectorScore: 0.9 },
        { chunkId: 'b', chunkIndex: 1, keywordScore: 0.2, vectorScore: 0.2 },
      ],
      { mode: 'hybrid', topK: 10, threshold: 0, keywordWeight: 0.5, vectorWeight: 0.5 },
    );
    const fusedA = pool.find((item) => item.candidate.chunkId === 'a')!.score;
    const fusedB = pool.find((item) => item.candidate.chunkId === 'b')!.score;
    const ranked = applyRerankScores(
      pool,
      new Map([
        ['a', 0.4],
        ['b', 0.9],
      ]),
      {
        topK: 5,
        threshold: 0.1,
        rerankWeight: 0.2,
      },
    );
    expect(ranked.map((item) => item.candidate.chunkId)).toEqual(['a', 'b']);
    expect(ranked[0]!.score).toBeCloseTo(0.2 * 0.4 + 0.8 * fusedA, 6);
    expect(ranked[1]!.score).toBeCloseTo(0.2 * 0.9 + 0.8 * fusedB, 6);
  });

  it('重排生效时返回重排排序并改用重排阈值', () => {
    const pool = rankRetrievalCandidates(
      [
        { chunkId: 'a', chunkIndex: 0, keywordScore: 0.4, vectorScore: 0.6 },
        { chunkId: 'b', chunkIndex: 1, keywordScore: 0.3, vectorScore: 0.5 },
      ],
      { mode: 'hybrid', topK: 10, threshold: 0 },
    );
    const fallback = rankRetrievalCandidates(
      [
        { chunkId: 'a', chunkIndex: 0, keywordScore: 0.4, vectorScore: 0.6 },
        { chunkId: 'b', chunkIndex: 1, keywordScore: 0.3, vectorScore: 0.5 },
      ],
      { mode: 'hybrid', topK: 5, threshold: 0.35 },
    );
    const selection = selectRankedWithRerank({
      pool,
      outcome: {
        applied: true,
        scores: new Map([
          ['a', 0.2],
          ['b', 0.8],
        ]),
        reason: null,
        latencyMs: 10,
      },
      topK: 5,
      fusionThreshold: 0.35,
      rerankThreshold: 0.5,
      fallbackRanked: fallback,
    });
    expect(selection.applied).toBe(true);
    expect(selection.threshold).toBe(0.5);
    expect(selection.fallbackReason).toBeNull();
    expect(selection.ranked.map((item) => item.candidate.chunkId)).toEqual(['b']);
  });

  it('重排超时或失败时原样回落融合分排序与融合阈值', () => {
    const candidates = [
      { chunkId: 'a', chunkIndex: 0, keywordScore: 0.4, vectorScore: 0.7 },
      { chunkId: 'b', chunkIndex: 1, keywordScore: 0.3, vectorScore: 0.5 },
    ];
    const fallback = rankRetrievalCandidates(candidates, {
      mode: 'hybrid',
      topK: 5,
      threshold: 0.35,
    });
    for (const reason of ['timeout', 'error', 'invalid_response', 'unavailable'] as const) {
      const selection = selectRankedWithRerank({
        pool: rankRetrievalCandidates(candidates, { mode: 'hybrid', topK: 5, threshold: 0 }),
        outcome: { applied: false, scores: null, reason, latencyMs: 5000 },
        topK: 5,
        fusionThreshold: 0.35,
        rerankThreshold: 0.9,
        fallbackRanked: fallback,
      });
      expect(selection.applied).toBe(false);
      expect(selection.threshold).toBe(0.35);
      expect(selection.fallbackReason).toBe(reason);
      expect(selection.ranked.map((item) => [item.candidate.chunkId, item.score])).toEqual(
        fallback.map((item) => [item.candidate.chunkId, item.score]),
      );
    }
    const untouched = selectRankedWithRerank({
      pool: [],
      outcome: null,
      topK: 5,
      fusionThreshold: 0.35,
      rerankThreshold: 0.9,
      fallbackRanked: fallback,
    });
    expect(untouched.applied).toBe(false);
    expect(untouched.fallbackReason).toBeNull();
    expect(untouched.ranked).toEqual(fallback);
  });
});

describe('rerankCandidates 调用 rerank 模型 API', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    mocks.resolveRerankModel.mockReset();
    mocks.recordUsageEvent.mockReset();
  });

  it('成功时调用 /rerank 协议、映射分数并记录用量', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        results: [
          { index: 0, relevance_score: 0.2 },
          { index: 1, relevance_score: 0.9 },
        ],
        usage: { total_tokens: 12 },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    mocks.recordUsageEvent.mockResolvedValue(undefined);
    const outcome = await rerankCandidates({
      userId: 'user-1',
      query: '报销需要谁审批？',
      candidates: [CANDIDATES[0]!, { ...CANDIDATES[1]!, text: '甲'.repeat(1500) }],
      model: RERANK_MODEL,
      timeoutMs: 5000,
      requestId: 'req-1',
    });
    expect(outcome.applied).toBe(true);
    expect(outcome.reason).toBeNull();
    expect(outcome.scores?.get('chunk-a')).toBeCloseTo(0.2);
    expect(outcome.scores?.get('chunk-b')).toBeCloseTo(0.9);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://rerank.example.test/v1/rerank');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      Authorization: 'Bearer synthetic-rerank-key',
      'Content-Type': 'application/json',
      'X-Trace': 'rerank-test',
    });
    const body = JSON.parse(String(init.body)) as {
      model: string;
      query: string;
      documents: string[];
      top_n: number;
    };
    expect(body).toMatchObject({
      model: 'synthetic-rerank',
      query: '报销需要谁审批？',
      top_n: 2,
    });
    expect(body.documents[1]).toContain('…');
    expect(body.documents[1]!.length).toBeLessThan(RERANK_MAX_EXCERPT_CHARS + 10);
    expect(mocks.recordUsageEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'success',
        operation: 'chat',
        promptTokens: 12,
        completionTokens: 0,
        providerKey: 'jina',
        modelName: 'synthetic-rerank',
      }),
    );
  });

  it('未显式传入模型时解析 rerankModelId，缺省自动选择首个启用 rerank 模型；无模型返回 unavailable', async () => {
    mocks.resolveRerankModel.mockResolvedValueOnce(RERANK_MODEL);
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        results: [
          { index: 0, relevance_score: 0.8 },
          { index: 1, relevance_score: 0.1 },
        ],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    mocks.recordUsageEvent.mockResolvedValue(undefined);
    const ok = await rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
      rerankModelId: '11111111-1111-4111-8111-111111111111',
      timeoutMs: 5000,
    });
    expect(ok.applied).toBe(true);
    expect(mocks.resolveRerankModel).toHaveBeenCalledWith(
      'user-1',
      '11111111-1111-4111-8111-111111111111',
    );

    mocks.resolveRerankModel.mockResolvedValueOnce(null);
    const unavailable = await rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
      timeoutMs: 5000,
    });
    expect(unavailable).toMatchObject({ applied: false, scores: null, reason: 'unavailable' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('超过超时预算时中止请求并回落为 timeout', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          });
        });
      }),
    );
    mocks.recordUsageEvent.mockResolvedValue(undefined);
    const pending = rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
      model: RERANK_MODEL,
      timeoutMs: 3000,
      requestId: 'req-timeout',
    });
    await vi.advanceTimersByTimeAsync(3000);
    const outcome = await pending;
    expect(outcome).toMatchObject({ applied: false, scores: null, reason: 'timeout' });
    expect(mocks.recordUsageEvent).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed', promptTokens: 0 }),
    );
  });

  it('上游失败回落 error，响应无效回落 invalid_response', async () => {
    mocks.recordUsageEvent.mockResolvedValue(undefined);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'boom' }, 503)));
    const failed = await rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
      model: RERANK_MODEL,
      timeoutMs: 5000,
    });
    expect(failed).toMatchObject({ applied: false, scores: null, reason: 'error' });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ results: 'invalid' })));
    const invalid = await rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
      model: RERANK_MODEL,
      timeoutMs: 5000,
    });
    expect(invalid).toMatchObject({ applied: false, scores: null, reason: 'invalid_response' });
  });

  it('调用方取消时抛出取消错误而不是静默回落', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          });
        });
      }),
    );
    mocks.recordUsageEvent.mockResolvedValue(undefined);
    const abort = new AbortController();
    const pending = rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
      model: RERANK_MODEL,
      timeoutMs: 5000,
      signal: abort.signal,
    });
    abort.abort();
    await expect(pending).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
      details: { cancelled: true },
    });
  });
});
