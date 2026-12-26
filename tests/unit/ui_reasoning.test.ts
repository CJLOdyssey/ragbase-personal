import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REASONING_EFFORT,
  REASONING_EFFORT_OPTIONS,
  parseReasoningEffort,
  reasoningEffortLabel,
  storeReasoningEffort,
  toWireReasoningEffort,
} from '@/lib/ui/reasoning';

describe('推理强度档位', () => {
  it('按豆包口径给全五档：低 / 中 / 高 / 极高 / 最高', () => {
    expect(REASONING_EFFORT_OPTIONS.map((option) => option.value)).toEqual([
      'low',
      'medium',
      'high',
      'xhigh',
      'max',
    ]);
    expect(REASONING_EFFORT_OPTIONS.map((option) => option.label)).toEqual([
      '低',
      '中',
      '高',
      '极高',
      '最高',
    ]);
  });

  it('极高/最高 落到请求时收敛为 high，其余三档原样下发', () => {
    expect(toWireReasoningEffort('low')).toBe('low');
    expect(toWireReasoningEffort('medium')).toBe('medium');
    expect(toWireReasoningEffort('high')).toBe('high');
    expect(toWireReasoningEffort('xhigh')).toBe('high');
    expect(toWireReasoningEffort('max')).toBe('high');
  });

  it('默认档位为「高」，与不传字段时的服务商默认一致', () => {
    expect(DEFAULT_REASONING_EFFORT).toBe('high');
    expect(reasoningEffortLabel(DEFAULT_REASONING_EFFORT)).toBe('高');
  });

  it('标签覆盖三档，且未知值回落到默认档', () => {
    expect(reasoningEffortLabel('low')).toBe('低');
    expect(reasoningEffortLabel('medium')).toBe('中');
    expect(reasoningEffortLabel('high')).toBe('高');
    expect(reasoningEffortLabel('xhigh')).toBe('极高');
    expect(reasoningEffortLabel('max')).toBe('最高');
  });

  it('解析已存储的值：合法值原样返回，空值与脏值回落默认', () => {
    expect(parseReasoningEffort('low')).toBe('low');
    expect(parseReasoningEffort(' medium ')).toBe('medium');
    expect(parseReasoningEffort('high')).toBe('high');
    expect(parseReasoningEffort('xhigh')).toBe('xhigh');
    expect(parseReasoningEffort('max')).toBe('max');
    expect(parseReasoningEffort(null)).toBe('high');
    expect(parseReasoningEffort('')).toBe('high');
    expect(parseReasoningEffort('ultra')).toBe('high');
  });

  it('没有 window 时写入不抛错（SSR / 隐私模式）', () => {
    expect(() => storeReasoningEffort('low')).not.toThrow();
  });
});
