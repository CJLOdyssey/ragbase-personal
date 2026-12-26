import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasRetrievalScope, shouldRefuseOnMiss } from '@/lib/chat/miss_gate';

const root = process.cwd();
const read = (relative: string) => readFile(resolve(root, relative), 'utf8');

describe('未命中判定：范围语义与命中语义分离', () => {
  it('没有检索范围时，即使检索层返回 no_hit 也不得拒答', () => {
    expect(
      shouldRefuseOnMiss({ hasScope: false, answerType: 'no_hit', citationCount: 0 }),
    ).toBe(false);
  });

  it('没有检索范围且没有引用时，仍要继续生成通用回答', () => {
    expect(
      shouldRefuseOnMiss({ hasScope: false, answerType: 'rag', citationCount: 0 }),
    ).toBe(false);
  });

  it('有检索范围且检索层报 no_hit 时必须拒答', () => {
    expect(
      shouldRefuseOnMiss({ hasScope: true, answerType: 'no_hit', citationCount: 0 }),
    ).toBe(true);
  });

  it('有检索范围且引用为空时必须拒答，不能拿常识顶替', () => {
    expect(
      shouldRefuseOnMiss({ hasScope: true, answerType: 'rag', citationCount: 0 }),
    ).toBe(true);
  });

  it('有检索范围且命中引用时正常生成', () => {
    expect(
      shouldRefuseOnMiss({ hasScope: true, answerType: 'rag', citationCount: 3 }),
    ).toBe(false);
  });

  it('空知识库加空附件视为没有范围', () => {
    expect(hasRetrievalScope([], [])).toBe(false);
  });

  it('只选知识库视为有范围', () => {
    expect(hasRetrievalScope(['kb-a'], [])).toBe(true);
  });

  it('只挂附件视为有范围', () => {
    expect(hasRetrievalScope([], ['doc-a'])).toBe(true);
  });
});

describe('调用点不得回退到「只看命中不看范围」', () => {
  it('对话服务必须经由 shouldRefuseOnMiss 判定未命中', async () => {
    const source = await read('src/lib/chat/service.ts');
    expect(source).toContain('shouldRefuseOnMiss');
    expect(source).toContain('hasRetrievalScope');
    // 旧写法把“没有范围”和“没命中”混成一个分支，必须不再出现。
    expect(source).not.toContain('if (answerType === \'no_hit\' || citations.length === 0) {');
  });

  it('检索日志必须记录过滤前最高分，而不是只记录过线结果', async () => {
    const source = await read('src/lib/retrieval/service.ts');
    expect(source).toContain('prefilterMaxScore');
    expect(source).toContain('belowThresholdCount');
  });
});
