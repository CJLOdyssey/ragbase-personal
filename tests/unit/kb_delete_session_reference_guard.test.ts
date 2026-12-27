import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 删库防悬空引用守卫。
 *
 * 语义：知识库被软删除时，必须同事务清掉 `chat_sessions.kb_ids` 里对它的引用。
 * 否则会话仍按"已绑定知识库"渲染，但检索侧查不到该库，只静默降级成 direct 回答，
 * 用户看到"绑了库"却没有引用，无法解释也没法自查。
 *
 * 断言（源码级，避免依赖真实数据库）：
 * 1. `softDeleteKnowledgeBase` 函数体内出现 `update(chatSessions)`；
 * 2. 用 `array_remove` 精确移除该 kb id，而不是整列覆盖（否则会连带清掉其他库）；
 * 3. 清理语句位于 `getDb().transaction` 的同一个事务体内（在函数最后的 `});` 之前）。
 *
 * 冻结点：2026-12-27（生产实测 18 个会话存在悬空引用后补上）。
 */

const SERVICE = readFileSync(join(process.cwd(), 'src/lib/knowledge/service.ts'), 'utf8');

function functionBody(name: string): string {
  const start = SERVICE.indexOf(`export async function ${name}`);
  expect(start, `未找到 ${name}`).toBeGreaterThan(-1);
  const next = SERVICE.indexOf('\nexport async function', start + 1);
  return next === -1 ? SERVICE.slice(start) : SERVICE.slice(start, next);
}

describe('知识库软删除必须清理会话引用', () => {
  const body = functionBody('softDeleteKnowledgeBase');

  it('同事务更新 chat_sessions', () => {
    expect(body).toContain('getDb().transaction');
    expect(body).toContain('.update(chatSessions)');
    // 清理必须在事务体内：出现在事务结束 `});` 之前
    const txEnd = body.lastIndexOf('  });');
    const cleanup = body.indexOf('.update(chatSessions)');
    expect(cleanup).toBeGreaterThan(-1);
    expect(cleanup).toBeLessThan(txEnd);
  });

  it('按 id 精确移除而不是整列覆盖', () => {
    expect(body).toContain('array_remove(${chatSessions.kbIds}');
    expect(body).toContain('${kbId}::uuid = ANY(${chatSessions.kbIds})');
    // 禁止把 kb_ids 直接写成空数组来"解决"悬空引用（会连带清掉同一会话的其他知识库）
    expect(body).not.toMatch(/kbIds:\s*\[\s*\]/);
  });
});
