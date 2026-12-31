import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildQueryOptimizeMessages,
  optimizeSearchQuery,
  parseOptimizedQuery,
} from '@/lib/retrieval/query_optimize';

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

describe('搜索问题优化', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('清洗模型输出：去标签/引号/截断', () => {
    expect(parseOptimizedQuery('优化后的问题：“关于 Python 的介绍和使用等问题”')).toBe(
      '关于 Python 的介绍和使用等问题',
    );
    expect(parseOptimizedQuery('```\n「检索问题：什么是 RAG」\n```')).toBe('什么是 RAG');
    expect(parseOptimizedQuery('  ')).toBeNull();
    expect(parseOptimizedQuery('字'.repeat(600))?.length).toBe(500);
  });

  it('提示词包含对话背景与用户问题', () => {
    const messages = buildQueryOptimizeMessages('支持哪些格式', '当前对话与 GTA5 有关');
    expect(messages[1]?.content).toContain('对话背景：当前对话与 GTA5 有关');
    expect(messages[1]?.content).toContain('用户问题：支持哪些格式');
  });

  it('背景为空时不调用模型并回落原句', async () => {
    const result = await optimizeSearchQuery({
      userId: 'u1',
      query: ' 支持哪些格式 ',
      background: '   ',
    });
    expect(result).toMatchObject({ query: '支持哪些格式', optimized: false, reason: 'empty_bg' });
    expect(mocks.streamChat).not.toHaveBeenCalled();
  });

  it('模型返回有效问题时采用优化句', async () => {
    mocks.streamChat.mockImplementation(async function* () {
      yield { type: 'content', delta: '知识库支持哪些文档格式' };
      yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 8 } };
    });
    mocks.resolveChatModel.mockResolvedValue({
      provider_key: 'deepseek',
      model_name: 'deepseek-chat',
    });
    const result = await optimizeSearchQuery({
      userId: 'u1',
      query: '支持哪些格式',
      background: '当前对话与知识库导入有关',
      requestId: 'r1',
    });
    expect(result.optimized).toBe(true);
    expect(result.query).toBe('知识库支持哪些文档格式');
    expect(result.reason).toBe('applied');
  });

  it('可按应用级检索配置指定问题优化模型', async () => {
    mocks.streamChat.mockImplementation(async function* () {
      yield { type: 'content', delta: '知识库支持哪些文档格式' };
      yield { type: 'usage', usage: { prompt_tokens: 10, completion_tokens: 8 } };
    });
    mocks.resolveChatModel.mockResolvedValue({
      provider_key: 'deepseek',
      model_name: 'deepseek-chat',
    });
    const result = await optimizeSearchQuery({
      userId: 'u1',
      query: '支持哪些格式',
      background: '当前对话与知识库导入有关',
      modelId: '22222222-2222-4222-8222-222222222222',
    });
    expect(result.optimized).toBe(true);
    expect(mocks.resolveChatModel).toHaveBeenCalledWith(
      'u1',
      '22222222-2222-4222-8222-222222222222',
    );
  });

  it('模型失败时回落原句且不抛错', async () => {
    mocks.streamChat.mockImplementation(() => {
      throw new Error('upstream down');
    });
    const result = await optimizeSearchQuery({
      userId: 'u1',
      query: '支持哪些格式',
      background: '当前对话与知识库导入有关',
    });
    expect(result).toMatchObject({ query: '支持哪些格式', optimized: false, reason: 'error' });
  });
});
