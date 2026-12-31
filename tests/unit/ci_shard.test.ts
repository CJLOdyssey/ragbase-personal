import { describe, expect, it } from 'vitest';
import { balanceShards } from '../../scripts/ci_shard.mjs';

describe('CI 测试分片', () => {
  it('按预估耗时贪心装箱，而不是按文件名奇偶分配', () => {
    const files = [
      { file: 'a.test.ts', estimateMs: 100 },
      { file: 'b.test.ts', estimateMs: 900 },
      { file: 'c.test.ts', estimateMs: 800 },
      { file: 'd.test.ts', estimateMs: 200 },
    ];

    const buckets = balanceShards(files, 2);

    expect(buckets).toHaveLength(2);
    const first = buckets[0]!;
    const second = buckets[1]!;
    expect(first.files).toContain('b.test.ts');
    expect(second.files).toContain('c.test.ts');
    expect(first.estimatedMs).toBeLessThanOrEqual(second.estimatedMs + 300);
    expect(buckets.flatMap((bucket) => bucket.files).sort()).toEqual(
      ['a.test.ts', 'b.test.ts', 'c.test.ts', 'd.test.ts'].sort(),
    );
  });

  it('每个分片不会重复或遗漏文件', () => {
    const files = Array.from({ length: 11 }, (_, index) => ({
      file: `file-${index}.test.ts`,
      estimateMs: 100 + index * 37,
    }));

    const buckets = balanceShards(files, 4);
    const assigned = buckets.flatMap((bucket) => bucket.files);

    expect(assigned).toHaveLength(11);
    expect(new Set(assigned).size).toBe(11);
  });
});
