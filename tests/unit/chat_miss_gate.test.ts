import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  hasRetrievalScope,
  normalizeAnswerType,
  resolveAnswerType,
  shouldRefuseOnMiss,
} from '@/lib/chat/miss_gate';

const root = process.cwd();
const read = (relative: string) => readFile(resolve(root, relative), 'utf8');

describe('未命中判定：范围语义与命中语义分离', () => {
  it('没有检索范围时，即使检索层返回 no_hit 也不得拒答', () => {
    expect(
      shouldRefuseOnMiss({
        hasScope: false,
        answerType: 'no_hit',
        citationCount: 0,
        attachmentCount: 0,
      }),
    ).toBe(false);
  });

  it('没有检索范围且没有引用时，仍要继续生成通用回答', () => {
    expect(
      shouldRefuseOnMiss({
        hasScope: false,
        answerType: 'direct',
        citationCount: 0,
        attachmentCount: 0,
      }),
    ).toBe(false);
  });

  it('有检索范围且检索层报 no_hit 时必须拒答', () => {
    expect(
      shouldRefuseOnMiss({
        hasScope: true,
        answerType: 'no_hit',
        citationCount: 0,
        attachmentCount: 0,
      }),
    ).toBe(true);
  });

  it('有检索范围且命中引用时正常生成', () => {
    expect(
      shouldRefuseOnMiss({
        hasScope: true,
        answerType: 'rag',
        citationCount: 3,
        attachmentCount: 0,
      }),
    ).toBe(false);
  });

  it('有知识库但未命中、同时挂了附件时不得拒答，附件本身就是材料', () => {
    expect(
      shouldRefuseOnMiss({
        hasScope: true,
        answerType: 'no_hit',
        citationCount: 0,
        attachmentCount: 1,
      }),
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

describe('三态推导：rag / direct / no_hit 不可合并', () => {
  it('命中分块即为 rag', () => {
    expect(
      resolveAnswerType({
        kbCount: 1,
        retrievalAnswerType: 'rag',
        citationCount: 2,
        attachmentCount: 0,
      }),
    ).toBe('rag');
  });

  it('未选知识库也未挂附件即为 direct', () => {
    expect(
      resolveAnswerType({
        kbCount: 0,
        retrievalAnswerType: 'no_hit',
        citationCount: 0,
        attachmentCount: 0,
      }),
    ).toBe('direct');
  });

  it('选了知识库但未命中且无附件才是 no_hit', () => {
    expect(
      resolveAnswerType({
        kbCount: 1,
        retrievalAnswerType: 'no_hit',
        citationCount: 0,
        attachmentCount: 0,
      }),
    ).toBe('no_hit');
  });

  it('选了知识库但未命中、另有附件时为 direct，不能报未命中', () => {
    expect(
      resolveAnswerType({
        kbCount: 1,
        retrievalAnswerType: 'no_hit',
        citationCount: 0,
        attachmentCount: 2,
      }),
    ).toBe('direct');
  });

  it('检索层声称 rag 但没有任何可引用分块时，不得记为 rag', () => {
    expect(
      resolveAnswerType({
        kbCount: 1,
        retrievalAnswerType: 'rag',
        citationCount: 0,
        attachmentCount: 0,
      }),
    ).toBe('no_hit');
  });

  it('历史记录的未知取值收敛为 rag', () => {
    expect(normalizeAnswerType('direct')).toBe('direct');
    expect(normalizeAnswerType('no_hit')).toBe('no_hit');
    expect(normalizeAnswerType('legacy')).toBe('rag');
    expect(normalizeAnswerType(null)).toBe('rag');
  });
});

describe('调用点不得回退到「只看命中不看范围」', () => {
  it('对话服务必须经由 shouldRefuseOnMiss 判定未命中', async () => {
    const source = await read('src/lib/chat/service.ts');
    expect(source).toContain('shouldRefuseOnMiss');
    expect(source).toContain('hasRetrievalScope');
    // 旧写法把“没有范围”和“没命中”混成一个分支，必须不再出现。
    expect(source).not.toContain("if (answerType === 'no_hit' || citations.length === 0) {");
  });

  it('检索日志必须记录过滤前最高分，而不是只记录过线结果', async () => {
    const source = await read('src/lib/retrieval/service.ts');
    expect(source).toContain('prefilterMaxScore');
    expect(source).toContain('belowThresholdCount');
  });

  it('回答人格跟随三态，且检索帧不得把 direct 报成未命中', async () => {
    const prompts = await read('src/lib/chat/prompts.ts');
    expect(prompts).toContain('DIRECT_SYSTEM_PROMPT');
    expect(prompts).toContain('input.direct === true ? DIRECT_SYSTEM_PROMPT : CHAT_SYSTEM_PROMPT');
    const service = await read('src/lib/chat/service.ts');
    expect(service).toContain("direct: answerType === 'direct'");
    expect(service).toContain('answer_type: answerType, citations');
  });

  it('附件不得把所属知识库并入检索范围', async () => {
    const service = await read('src/lib/chat/service.ts');
    expect(service).not.toContain('...attachments.map((item) => item.kb_id)');
    expect(service).toContain('const effectiveKbIds = kbIds;');
  });
});

describe('检索降级不得伪装成“资料里没有”', () => {
  it('降级拒答文案与未命中拒答文案互相独立', async () => {
    const prompts = await readFile('src/lib/chat/prompts.ts', 'utf8');
    expect(prompts).toContain('DEGRADED_NO_HIT_ANSWER');
    expect(prompts).toContain('资料检索服务暂时不可用');
  });

  it('service 在 degraded 时替换拒答文案', async () => {
    const source = await readFile('src/lib/chat/service.ts', 'utf8');
    expect(source).toContain(
      'retrieval.degraded ? DEGRADED_NO_HIT_ANSWER : FALLBACK_NO_HIT_ANSWER',
    );
    expect(source).not.toContain('answer: FALLBACK_NO_HIT_ANSWER,');
    expect(source).not.toContain('content: FALLBACK_NO_HIT_ANSWER }');
  });
});
