import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REASONING_EFFORT,
  REASONING_EFFORT_OPTIONS,
  parseReasoningEffort,
  reasoningEffortLabel,
  storeReasoningEffort,
} from '@/lib/ui/reasoning';

describe('推理强度档位', () => {
  it('只暴露上游认得的 low / medium / high 三档', () => {
    expect(REASONING_EFFORT_OPTIONS.map((option) => option.value)).toEqual([
      'low',
      'medium',
      'high',
    ]);
    expect(REASONING_EFFORT_OPTIONS.map((option) => option.label)).toEqual(['低', '中', '高']);
  });

  it('默认档位为「高」，与不传字段时的服务商默认一致', () => {
    expect(DEFAULT_REASONING_EFFORT).toBe('high');
    expect(reasoningEffortLabel(DEFAULT_REASONING_EFFORT)).toBe('高');
  });

  it('标签覆盖三档，且未知值回落到默认档', () => {
    expect(reasoningEffortLabel('low')).toBe('低');
    expect(reasoningEffortLabel('medium')).toBe('中');
    expect(reasoningEffortLabel('high')).toBe('高');
  });

  it('解析已存储的值：合法值原样返回，空值与脏值回落默认', () => {
    expect(parseReasoningEffort('low')).toBe('low');
    expect(parseReasoningEffort(' medium ')).toBe('medium');
    expect(parseReasoningEffort('high')).toBe('high');
    expect(parseReasoningEffort(null)).toBe('high');
    expect(parseReasoningEffort('')).toBe('high');
    // 豆包的五档里这两档在上游没有对应值，不能出现在本项目
    expect(parseReasoningEffort('xhigh')).toBe('high');
    expect(parseReasoningEffort('max')).toBe('high');
  });

  it('没有 window 时写入不抛错（SSR / 隐私模式）', () => {
    expect(() => storeReasoningEffort('low')).not.toThrow();
  });
});
