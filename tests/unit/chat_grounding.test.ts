import { describe, expect, it } from 'vitest';
import { findDanglingCitationIndexes, stripDanglingCitationMarkers } from '@/lib/chat/grounding';

describe('引用接地：越界编号必须被识别', () => {
  it('全部编号都在资料范围内时返回空', () => {
    expect(findDanglingCitationIndexes('结论 A [1]，结论 B [2]。', 2)).toEqual([]);
  });

  it('识别超出范围的编号并去重升序', () => {
    expect(findDanglingCitationIndexes('A [1] B [7] C [7] D [3]', 2)).toEqual([3, 7]);
  });

  it('没有引用标记时返回空', () => {
    expect(findDanglingCitationIndexes('这是一段没有引用的回答。', 0)).toEqual([]);
  });

  it('没有任何资料时，任何正编号都算越界', () => {
    expect(findDanglingCitationIndexes('根据资料 [1] 可知。', 0)).toEqual([1]);
  });
});

describe('引用接地：越界标记必须被清除，合法标记必须保留', () => {
  it('保留合法编号，删除越界编号', () => {
    expect(stripDanglingCitationMarkers('结论 A [1]，结论 B [9]。', 2)).toBe(
      '结论 A [1]，结论 B。',
    );
  });

  it('删除后不留多余空格', () => {
    expect(stripDanglingCitationMarkers('依据甲 [1] 与乙 [4] 可得。', 1)).toBe(
      '依据甲 [1] 与乙 可得。',
    );
  });

  it('全部越界时只留下正文', () => {
    expect(stripDanglingCitationMarkers('资料显示 [3] 成立 [5]。', 0)).toBe('资料显示 成立。');
  });

  it('没有越界时逐字返回原文', () => {
    const answer = '依据 [1] 与 [2] 可判定。';
    expect(stripDanglingCitationMarkers(answer, 2)).toBe(answer);
  });

  it('不会误删 [0] 之类的非引用方括号', () => {
    expect(stripDanglingCitationMarkers('数组下标 [0] 保持原样。', 0)).toBe(
      '数组下标 [0] 保持原样。',
    );
  });
});
