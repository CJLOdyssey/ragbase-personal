import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  countChunkCharacters,
  formatChunkCharCount,
  formatChunkTokenCount,
  normalizeChunkTokenCount,
} from '@/lib/ui/chunk_card';

describe('T87 分块卡片计数：字符数如实显示为「N 字」', () => {
  it('展示数字等于 Unicode 码点字符数，并附带「字」单位', () => {
    expect(countChunkCharacters('课程资料')).toBe(4);
    expect(countChunkCharacters('RAG知识库 v2')).toBe(9);
    expect(countChunkCharacters('a😀b')).toBe(3);
    expect(formatChunkCharCount('课程资料')).toBe('4 字');
    expect(formatChunkCharCount('')).toBe('0 字');
    expect(formatChunkCharCount('a😀b')).toBe('3 字');
  });

  it('仅有真实非负整数 token_count 时才显示 token 文案', () => {
    expect(normalizeChunkTokenCount(128)).toBe(128);
    expect(normalizeChunkTokenCount(0)).toBe(0);
    expect(formatChunkTokenCount(128)).toBe('128 tokens');
    expect(formatChunkTokenCount(0)).toBe('0 tokens');
    expect(normalizeChunkTokenCount(null)).toBeNull();
    expect(normalizeChunkTokenCount(undefined)).toBeNull();
    expect(normalizeChunkTokenCount(-1)).toBeNull();
    expect(normalizeChunkTokenCount(1.5)).toBeNull();
    expect(normalizeChunkTokenCount('128')).toBeNull();
    expect(formatChunkTokenCount(null)).toBeNull();
    expect(formatChunkTokenCount('128')).toBeNull();
  });

  it('分块卡片左下已移除 file-text 图标并改用字符数/token 辅助函数', () => {
    const source = readFileSync(
      join(
        process.cwd(),
        'src/app/(app)/knowledge-bases/[id]/items/[itemId]/item_detail_client.tsx',
      ),
      'utf8',
    );
    expect(source).not.toContain('<Icon name="file-text" size={12} /> {chunk.text.length}');
    expect(source).toContain('{formatChunkCharCount(chunk.text)}');
    expect(source).toContain('formatChunkTokenCount');
    const tokenSpan = /<span className="fgd-card-token">([\s\S]*?)<\/span>/.exec(source)?.[1] ?? '';
    expect(tokenSpan).toContain('formatChunkCharCount');
    expect(tokenSpan).not.toContain('<Icon');
  });
});
