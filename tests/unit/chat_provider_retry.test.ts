import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (relative: string) => readFile(resolve(root, relative), 'utf8');

describe('上游可恢复错误必须在客户端内重试', () => {
  it('429 与 5xx 被判为可重试，参数类 4xx 不重试', async () => {
    const source = await read('src/lib/model/chat_client.ts');
    expect(source).toContain('function isRetryableStatus');
    expect(source).toContain('status === 429');
    expect(source).toContain('status >= 500');
    // 400/401/403/404/422 属于配置或参数错误，重试没有意义
    expect(source).toContain(
      'status === 400 || status === 401 || status === 403 || status === 404 || status === 422',
    );
  });

  it('重试只发生在拿到响应头、尚未输出正文的阶段', async () => {
    const source = await read('src/lib/model/chat_client.ts');
    expect(source).toContain('for (let attempt = 1; attempt <= CHAT_INLINE_RETRY_ATTEMPTS');
    // 重试前必须释放响应体，否则连接不会被回收
    expect(source).toMatch(
      /await response\.body\?\.cancel\(\)\.catch\(\(\) => \{\}\);\s*\n\s*if \(target\.signal\?\.aborted\)/,
    );
    // 复用项目既有的重试策略，不另立一套退避参数
    expect(source).toContain('CHAT_RETRY_DELAYS_MS[');
  });
});

describe('重试预算只在单层持有', () => {
  it('传输层不再自旋，避免与上层循环叠乘', async () => {
    const source = await readFile('src/lib/model/chat_client.ts', 'utf8');
    expect(source).toContain('CHAT_INLINE_RETRY_ATTEMPTS = 1');
    expect(source).not.toContain('attempt <= CHAT_PROVIDER_MAX_ATTEMPTS');
  });
});

describe('首个 delta 之前的等待有独立预算', () => {
  it('预算收敛到 25s，重试只消耗剩余预算而不是 3×15s', async () => {
    const client = await read('src/lib/model/chat_client.ts');
    // 单次首字超时仍是 15s；新增的是「一个字都没出现」的总预算
    expect(client).toContain('CHAT_FIRST_CHUNK_TIMEOUT_MS = 15_000');
    expect(client).toContain('CHAT_FIRST_CONTENT_BUDGET_MS = 25_000');

    const service = await read('src/lib/chat/service.ts');
    expect(service).toContain('CHAT_FIRST_CONTENT_BUDGET_MS - noContentElapsed');
    // 剩余预算不足时直接结束本轮，避免把 15s 超时重试成约 47s 的干等
    expect(service).toMatch(/if \(remaining <= 1_000\)[\s\S]{0,240}return 'failed';/);
    // 每次尝试的首字超时取「默认」与「剩余预算」的较小值，并真正传给模型客户端
    expect(service).toContain('Math.min(CHAT_FIRST_CHUNK_TIMEOUT_MS, remaining)');
    expect(service).toContain('firstChunkTimeoutMs: attemptFirstChunkTimeoutMs');
    // 已经出过字之后的尝试不再受「首字」预算约束，仍用默认 15s
    expect(service).toMatch(
      /hasEmittedContent[\s\S]{0,120}attemptFirstChunkTimeoutMs = CHAT_FIRST_CHUNK_TIMEOUT_MS/,
    );
  });
});
