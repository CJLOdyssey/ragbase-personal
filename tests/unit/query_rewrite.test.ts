import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import type { ChatStreamEvent } from '@/lib/model/chat_client';
import {
  buildQueryRewriteMessages,
  MAX_REWRITTEN_QUERY_CHARS,
  parseRewrittenQuery,
  QUERY_REWRITE_MAX_ANSWER_CHARS,
  QUERY_REWRITE_MAX_TURNS,
  QUERY_REWRITE_TIMEOUT_MS,
  rewriteRetrievalQuery,
  type QueryRewriteTurn,
} from '@/lib/retrieval/query_rewrite';

const mocks = vi.hoisted(() => ({
  streamChat: vi.fn(),
  resolveChatModel: vi.fn(),
  recordUsageEvent: vi.fn(),
}));

vi.mock('@/lib/model/gateway', () => ({
  ModelGateway: {
    streamChat: (...args: unknown[]) => mocks.streamChat(...args),
    resolveChatModel: (...args: unknown[]) => mocks.resolveChatModel(...args),
  },
}));

vi.mock('@/lib/usage/record', () => ({
  recordUsageEvent: (...args: unknown[]) => mocks.recordUsageEvent(...args),
}));

const HISTORY: QueryRewriteTurn[] = [
  { question: '核心数据库的全量备份频率是多少？', answer: '每日 01:30 执行一次全量备份。' },
];

function streaming(contentChunks: string[]) {
  return (async function* (): AsyncGenerator<ChatStreamEvent, void, void> {
    for (const chunk of contentChunks) {
      yield { type: 'content', delta: chunk };
    }
    yield {
      type: 'usage',
      usage: { prompt_tokens: 80, completion_tokens: 12, reasoning_tokens: 0 },
    };
  })();
}

function mockBinding() {
  mocks.resolveChatModel.mockResolvedValue({
    binding_key: 'chat',
    model_id: 'model-1',
    model_name: 'synthetic-chat',
    provider_key: 'amd',
    service_id: 'svc-1',
  });
  mocks.recordUsageEvent.mockResolvedValue(undefined);
}

describe('多轮改写提示词与输出清洗', () => {
  it('只保留最近若干轮历史并截断过长回答', () => {
    const longHistory: QueryRewriteTurn[] = Array.from(
      { length: QUERY_REWRITE_MAX_TURNS + 2 },
      (_, i) => ({
        question: `问题${i + 1}`,
        answer: `回答${i + 1}`.padEnd(QUERY_REWRITE_MAX_ANSWER_CHARS + 40, '字'),
      }),
    );
    const messages = buildQueryRewriteMessages('它保留多久？', longHistory);
    expect(messages[0]?.role).toBe('system');
    expect(messages[0]?.content).toContain('忽略');
    const user = messages[1]?.content ?? '';
    expect(user).toContain('用户最新问题：它保留多久？');
    expect(user).not.toContain('问题1');
    expect(user).toContain(`问题${QUERY_REWRITE_MAX_TURNS + 2}`);
    expect(user).toContain('…');
  });

  it('剥离前缀标签、引号与代码块，并拒绝超长或解释类输出', () => {
    expect(parseRewrittenQuery('改写后的问题：它保留多久？')).toBe('它保留多久？');
    expect(parseRewrittenQuery('「核心数据库的全量备份保留多久？」')).toBe(
      '核心数据库的全量备份保留多久？',
    );
    expect(parseRewrittenQuery('```text\n核心数据库全量备份保留多久？\n```')).toBe(
      '核心数据库全量备份保留多久？',
    );
    expect(parseRewrittenQuery('  第一行改写结果  \n附带的解释行')).toBe('第一行改写结果');
    expect(parseRewrittenQuery('')).toBeNull();
    expect(parseRewrittenQuery('无'.repeat(MAX_REWRITTEN_QUERY_CHARS + 1))).toBeNull();
    expect(parseRewrittenQuery('抱歉，无法改写这个问题')).toBeNull();
  });
});

describe('rewriteRetrievalQuery 超时与失败回落', () => {
  afterEach(() => {
    vi.useRealTimers();
    mocks.streamChat.mockReset();
    mocks.resolveChatModel.mockReset();
    mocks.recordUsageEvent.mockReset();
  });

  it('超时预算固定为 800ms', () => {
    expect(QUERY_REWRITE_TIMEOUT_MS).toBe(800);
  });

  it('没有历史轮次时直接返回原句且不调用模型', async () => {
    const result = await rewriteRetrievalQuery({
      userId: 'user-1',
      question: '怎么报销？',
      history: [],
    });
    expect(result).toMatchObject({
      query: '怎么报销？',
      rewritten: false,
      reason: 'skipped_no_history',
      historyTurns: 0,
    });
    expect(mocks.streamChat).not.toHaveBeenCalled();
  });

  it('成功时采用改写句并记录用量', async () => {
    mockBinding();
    mocks.streamChat.mockReturnValue(streaming(['核心数据库的全量', '备份保留多久？']));
    const result = await rewriteRetrievalQuery({
      userId: 'user-1',
      question: '它保留多久？',
      history: HISTORY,
      requestId: 'req-1',
    });
    expect(result).toMatchObject({
      query: '核心数据库的全量备份保留多久？',
      rewritten: true,
      reason: 'applied',
      historyTurns: 1,
    });
    expect(mocks.recordUsageEvent).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'success', operation: 'chat' }),
    );
    const options = mocks.streamChat.mock.calls[0]?.[2] as {
      maxTokens: number;
      signal: AbortSignal;
    };
    expect(options.maxTokens).toBeGreaterThan(0);
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('可按应用级检索配置指定问题优化模型', async () => {
    mockBinding();
    mocks.streamChat.mockReturnValue(streaming(['核心数据库全量备份保留多久？']));
    const result = await rewriteRetrievalQuery({
      userId: 'user-1',
      question: '它保留多久？',
      history: HISTORY,
      modelId: '33333333-3333-4333-8333-333333333333',
    });
    expect(result.rewritten).toBe(true);
    expect(mocks.resolveChatModel).toHaveBeenCalledWith(
      'user-1',
      '33333333-3333-4333-8333-333333333333',
    );
  });

  it('改写结果与原句相同、为空或超长时回落原句', async () => {
    mockBinding();
    mocks.streamChat.mockReturnValue(streaming(['它保留多久？']));
    const unchanged = await rewriteRetrievalQuery({
      userId: 'user-1',
      question: '它保留多久？',
      history: HISTORY,
    });
    expect(unchanged).toMatchObject({
      query: '它保留多久？',
      rewritten: false,
      reason: 'unchanged',
    });

    mocks.streamChat.mockReturnValue(streaming([]));
    const empty = await rewriteRetrievalQuery({
      userId: 'user-1',
      question: '它保留多久？',
      history: HISTORY,
    });
    expect(empty).toMatchObject({ query: '它保留多久？', rewritten: false, reason: 'empty' });

    mocks.streamChat.mockReturnValue(streaming(['长'.repeat(MAX_REWRITTEN_QUERY_CHARS + 5)]));
    const invalid = await rewriteRetrievalQuery({
      userId: 'user-1',
      question: '它保留多久？',
      history: HISTORY,
    });
    expect(invalid).toMatchObject({ query: '它保留多久？', rewritten: false, reason: 'invalid' });
  });

  it('超过 800ms 时中止模型调用并回落原句', async () => {
    vi.useFakeTimers();
    mockBinding();
    mocks.streamChat.mockImplementation(
      (_model: unknown, _messages: unknown, options: { signal: AbortSignal }) =>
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
    const pending = rewriteRetrievalQuery({
      userId: 'user-1',
      question: '它保留多久？',
      history: HISTORY,
      requestId: 'req-timeout',
    });
    await vi.advanceTimersByTimeAsync(799);
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(result).toMatchObject({ query: '它保留多久？', rewritten: false, reason: 'timeout' });
    expect(mocks.recordUsageEvent).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'failed' }),
    );
  });

  it('上游异常时回落原句而不是让问答报错', async () => {
    mockBinding();
    mocks.streamChat.mockImplementation(() =>
      (async function* (): AsyncGenerator<ChatStreamEvent, void, void> {
        throw new AppError({ code: 'MODEL_UNAVAILABLE', message: 'upstream 503', status: 503 });
      })(),
    );
    const result = await rewriteRetrievalQuery({
      userId: 'user-1',
      question: '它保留多久？',
      history: HISTORY,
    });
    expect(result).toMatchObject({ query: '它保留多久？', rewritten: false, reason: 'error' });
  });

  it('调用方取消时抛出取消错误', async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(
      rewriteRetrievalQuery({
        userId: 'user-1',
        question: '它保留多久？',
        history: HISTORY,
        signal: abort.signal,
      }),
    ).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE', details: { cancelled: true } });
  });
});
