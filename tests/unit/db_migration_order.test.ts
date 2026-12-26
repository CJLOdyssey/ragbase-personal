import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * 迁移顺序守卫。
 *
 * Drizzle 的 migrator 只执行 `created_at`（journal 里的 `when`）大于库中最后一条记录的迁移。
 * 手写 journal 条目时给错时间戳，会让新迁移被判定为"早于已应用记录"而**静默跳过**：
 * 代码开始写新列，数据库却没这一列，整条链路在运行时才炸。
 * 0014 就踩过这个坑（`when` 比 0013 小 12.7 小时），这条守卫防止再次发生。
 */
const folder = 'src/lib/db/migrations';
const journal = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, 'utf8')) as {
  entries: { idx: number; when: number; tag: string }[];
};

describe('数据库迁移顺序', () => {
  it('journal 时间戳严格递增（否则新迁移会被 Drizzle 跳过）', () => {
    const stale: string[] = [];
    for (let i = 1; i < journal.entries.length; i += 1) {
      const prev = journal.entries[i - 1]!;
      const current = journal.entries[i]!;
      if (current.when <= prev.when) {
        stale.push(`${current.tag} (when=${current.when}) <= ${prev.tag} (when=${prev.when})`);
      }
    }
    expect(stale, `迁移时间戳倒挂：\n${stale.join('\n')}`).toEqual([]);
  });

  it('idx 连续且从 0 开始', () => {
    expect(journal.entries.map((entry) => entry.idx)).toEqual(
      journal.entries.map((_, index) => index),
    );
  });

  it('每条 journal 条目都有对应的 .sql 文件，且没有游离的 sql 文件', () => {
    const files = readdirSync(folder)
      .filter((name) => name.endsWith('.sql'))
      .map((name) => name.replace(/\.sql$/, ''))
      .sort();
    const tags = journal.entries.map((entry) => entry.tag).sort();
    expect(files).toEqual(tags);
  });
});
