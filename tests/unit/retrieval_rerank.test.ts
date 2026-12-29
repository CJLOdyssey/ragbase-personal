import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import type { ChatStreamEvent } from '@/lib/model/chat_client';
import {
  applyRerankScores,
  buildRerankMessages,
  parseRerankScores,
  RERANK_MAX_EXCERPT_CHARS,
  rerankCandidates,
  selectRankedWithRerank,
  type RerankCandidateInput,
} from '@/lib/retrieval/rerank';
import { rankRetrievalCandidates } from '@/lib/retrieval/scoring';

const mocks = vi.hoisted(() => ({
  streamChat: vi.fn(),
  resolveChatBinding: vi.fn(),
  recordUsageEvent: vi.fn(),
}));

vi.mock('@/lib/model/gateway', () => ({
  ModelGateway: {
    streamChat: (...args: unknown[]) => mocks.streamChat(...args),
    resolveChatBinding: (...args: unknown[]) => mocks.resolveChatBinding(...args),
  },
}));

vi.mock('@/lib/usage/record', () => ({
  recordUsageEvent: (...args: unknown[]) => mocks.recordUsageEvent(...args),
}));

function usageEvent(prompt = 100, completion = 20): ChatStreamEvent {
  return {
    type: 'usage',
    usage: { prompt_tokens: prompt, completion_tokens: completion, reasoning_tokens: 0 },
  };
}

function streaming(contentChunks: string[], options: { includeUsage?: boolean } = {}) {
  return (async function* (): AsyncGenerator<ChatStreamEvent, void, void> {
    for (const chunk of contentChunks) {
      yield { type: 'content', delta: chunk };
    }
    if (options.includeUsage !== false) {
      yield usageEvent();
    }
  })();
}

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

describe('重排提示词与解析', () => {
  it('提示词携带问题、编号候选并对超长片段截断', () => {
    const messages = buildRerankMessages('出差怎么报销？', [
      { ...CANDIDATES[0]!, text: '甲'.repeat(RERANK_MAX_EXCERPT_CHARS + 50) },
      CANDIDATES[1]!,
    ]);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('{"scores":[{"id":候选编号,"score":分数}]}');
    expect(messages[0]?.content).toContain('忽略');
    const user = messages[1]?.content ?? '';
    expect(user).toContain('问题：出差怎么报销？');
    expect(user).toContain('[1] 文档《doc-a.md》第 1 块');
    expect(user).toContain('[2] 文档《doc-b.md》第 3 块');
    expect(user).toContain('…');
    expect(user).not.toContain('甲'.repeat(RERANK_MAX_EXCERPT_CHARS + 1));
  });

  it('解析 JSON 对象、数组与代码块包装，并把 0–10 归一到 0–1', () => {
    const fromObject = parseRerankScores('{"scores":[{"id":1,"score":10},{"id":2,"score":4}]}', 2);
    expect(fromObject?.get(1)).toBe(1);
    expect(fromObject?.get(2)).toBeCloseTo(0.4);

    const fromArray = parseRerankScores('[{"id":"1","score":"7"},{"id":"2","score":0}]', 2);
    expect(fromArray?.get(1)).toBeCloseTo(0.7);
    expect(fromArray?.get(2)).toBe(0);

    const wrapped = parseRerankScores(
      '```json\n{"scores":[{"id":1,"score":8},{"id":2,"score":6}]}\n```',
      2,
    );
    expect(wrapped?.get(1)).toBeCloseTo(0.8);
    expect(wrapped?.size).toBe(2);

    const noisy = parseRerankScores(
      '结果如下：{"scores":[{"id":1,"score":12},{"id":2,"score":-3}]} 以上。',
      2,
    );
    expect(noisy?.get(1)).toBe(1);
    expect(noisy?.get(2)).toBe(0);
  });

  it('无效 JSON、越界 id 或覆盖不足一半时返回 null 触发回落', () => {
    expect(parseRerankScores('完全不是 JSON', 2)).toBeNull();
    expect(parseRerankScores('{"scores":[{"id":3,"score":8},{"id":4,"score":8}]}', 2)).toBeNull();
    expect(parseRerankScores('{"scores":[{"id":1,"score":8}]}', 4)).toBeNull();
    expect(parseRerankScores('', 2)).toBeNull();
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
    // 同分 0.9 时融合分更高的 c 排在 b 前面（c 融合分 0.33 > b 0.43? 实际 b 更高）
    expect(ranked.map((item) => item.candidate.chunkId)).toEqual(['b', 'c']);
    expect(ranked[0]?.score).toBe(0.9);
    // 低于阈值被过滤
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
    // 重排分 b 更高，但权重 0.2 时融合分高的 a 仍排前。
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
    // 未尝试重排（未启用或候选为空）也保持融合分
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

describe('rerankCandidates 超时与失败回落', () => {
  afterEach(() => {
    vi.useRealTimers();
    mocks.streamChat.mockReset();
    mocks.resolveChatBinding.mockReset();
    mocks.recordUsageEvent.mockReset();
  });

  it('成功时归一化分数并记录用量', async () => {
    mocks.resolveChatBinding.mockResolvedValue({
      binding_key: 'chat',
      model_id: 'model-1',
      model_name: 'synthetic-chat',
      provider_key: 'amd',
      service_id: 'svc-1',
    });
    mocks.streamChat.mockReturnValue(
      streaming(['{"scores":[', '{"id":1,"score":2},{"id":2,"score":9}]}']),
    );
    mocks.recordUsageEvent.mockResolvedValue(undefined);
    const outcome = await rerankCandidates({
      userId: 'user-1',
      query: '报销需要谁审批？',
      candidates: CANDIDATES,
      timeoutMs: 5000,
      requestId: 'req-1',
    });
    expect(outcome.applied).toBe(true);
    expect(outcome.reason).toBeNull();
    expect(outcome.scores?.get('chunk-a')).toBeCloseTo(0.2);
    expect(outcome.scores?.get('chunk-b')).toBeCloseTo(0.9);
    expect(mocks.recordUsageEvent).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'success', operation: 'chat', completionTokens: 20 }),
    );
    const options = mocks.streamChat.mock.calls[0]?.[3] as {
      maxTokens: number;
      signal: AbortSignal;
    };
    expect(options.maxTokens).toBeGreaterThan(0);
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('超过超时预算时中止调用并回落为 timeout', async () => {
    vi.useFakeTimers();
    mocks.resolveChatBinding.mockResolvedValue({
      binding_key: 'chat',
      model_id: 'model-1',
      model_name: 'synthetic-chat',
      provider_key: 'amd',
      service_id: 'svc-1',
    });
    mocks.recordUsageEvent.mockResolvedValue(undefined);
    mocks.streamChat.mockImplementation(
      (_userId: string, _key: string, _messages: unknown, options: { signal: AbortSignal }) =>
        (async function* (): AsyncGenerator<ChatStreamEvent, void, void> {
          await new Promise<void>((_resolve, reject) => {
            options.signal.addEventListener('abort', () => {
              reject(
                new AppError({
                  code: 'MODEL_UNAVAILABLE',
                  message: 'cancelled',
                  status: 503,
                  details: { cancelled: true },
                }),
              );
            });
          });
        })(),
    );
    const pending = rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
      timeoutMs: 3000,
      requestId: 'req-timeout',
    });
    await vi.advanceTimersByTimeAsync(3000);
    const outcome = await pending;
    expect(outcome).toMatchObject({ applied: false, scores: null, reason: 'timeout' });
    expect(mocks.recordUsageEvent).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed' }),
    );
  });

  it('上游失败时回落为 error，模型未配置时回落为 unavailable', async () => {
    mocks.resolveChatBinding.mockResolvedValue({
      binding_key: 'chat',
      model_id: 'model-1',
      model_name: 'synthetic-chat',
      provider_key: 'amd',
      service_id: 'svc-1',
    });
    mocks.recordUsageEvent.mockResolvedValue(undefined);
    mocks.streamChat.mockImplementation(() =>
      (async function* (): AsyncGenerator<ChatStreamEvent, void, void> {
        throw new AppError({ code: 'MODEL_UNAVAILABLE', message: 'upstream 503', status: 503 });
      })(),
    );
    const failed = await rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
      timeoutMs: 5000,
    });
    expect(failed).toMatchObject({ applied: false, scores: null, reason: 'error' });

    mocks.streamChat.mockImplementation(() =>
      (async function* (): AsyncGenerator<ChatStreamEvent, void, void> {
        throw new AppError({ code: 'MODEL_NOT_CONFIGURED', message: '未配置', status: 503 });
      })(),
    );
    const unavailable = await rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
      timeoutMs: 5000,
    });
    expect(unavailable).toMatchObject({ applied: false, scores: null, reason: 'unavailable' });
  });

  it('响应不是合法分数时回落为 invalid_response', async () => {
    mocks.resolveChatBinding.mockResolvedValue({
      binding_key: 'chat',
      model_id: 'model-1',
      model_name: 'synthetic-chat',
      provider_key: 'amd',
      service_id: 'svc-1',
    });
    mocks.recordUsageEvent.mockResolvedValue(undefined);
    mocks.streamChat.mockReturnValue(streaming(['这里没有 JSON']));
    const outcome = await rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
      timeoutMs: 5000,
    });
    expect(outcome).toMatchObject({ applied: false, scores: null, reason: 'invalid_response' });
  });

  it('调用方取消时抛出取消错误而不是静默回落', async () => {
    mocks.resolveChatBinding.mockResolvedValue({
      binding_key: 'chat',
      model_id: 'model-1',
      model_name: 'synthetic-chat',
      provider_key: 'amd',
      service_id: 'svc-1',
    });
    mocks.streamChat.mockImplementation(
      (_userId: string, _key: string, _messages: unknown, options: { signal: AbortSignal }) =>
        (async function* (): AsyncGenerator<ChatStreamEvent, void, void> {
          await new Promise<void>((_resolve, reject) => {
            options.signal.addEventListener('abort', () => {
              reject(
                new AppError({
                  code: 'MODEL_UNAVAILABLE',
                  message: 'cancelled',
                  status: 503,
                  details: { cancelled: true },
                }),
              );
            });
          });
        })(),
    );
    const abort = new AbortController();
    const pending = rerankCandidates({
      userId: 'user-1',
      query: '问题',
      candidates: CANDIDATES,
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
