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
