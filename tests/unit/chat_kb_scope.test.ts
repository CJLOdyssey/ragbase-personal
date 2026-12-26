import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  isAllKnowledgeBaseSelected,
  resolveKbLabel,
  resolveSelectedKbIds,
} from '@/lib/ui/chat_home';
import { resolveRetrievalScope } from '@/lib/ui/chat_page';

const root = process.cwd();
const read = (relative: string) => readFile(resolve(root, relative), 'utf8');

const kbs = [
  { id: 'kb-a', name: '产品手册' },
  { id: 'kb-b', name: '运营制度' },
];

describe('知识库范围显式化', () => {
  it('不选知识库时文案只说「未选择」，不新增解释性选项', () => {
    expect(resolveKbLabel([], kbs)).toBe('未选择');
    expect(resolveKbLabel([], [])).toBe('无知识库');
    expect(resolveKbLabel(['kb-a'], kbs)).toBe('产品手册');
    expect(resolveKbLabel(['kb-a', 'kb-b'], kbs)).toBe('全部知识库');
  });

  it('空选择就是空范围，不再回退成全部知识库', () => {
    expect(resolveSelectedKbIds([], ['kb-a', 'kb-b'])).toEqual([]);
    expect(resolveSelectedKbIds(['kb-b'], ['kb-a', 'kb-b'])).toEqual(['kb-b']);
    expect(isAllKnowledgeBaseSelected([], ['kb-a', 'kb-b'])).toBe(false);
  });

  it('首页与会话都不再把「未选」展开成全选', async () => {
    const home = await read('src/app/(app)/home_client.tsx');
    const chat = await read('src/app/(app)/chat/[id]/chat_client.tsx');
    // 首页默认空选择
    expect(home).toMatch(/useState<string\[\]>\(\[\]\)/);
    expect(home).not.toMatch(/knowledgeBases\.map\(\(item\) => item\.id\)\s*,\s*\)/);
    // 会话只取真实绑定，不兜底全量
    expect(chat).not.toMatch(/bound\.length > 0 \? bound : knowledgeBases\.map/);
    expect(chat).toMatch(/session\.kb_ids\.filter\(/);
  });

  it('知识库面板不新增解释性条目与说明文案', async () => {
    const parts = await read('src/components/composer/composer_parts.tsx');
    expect(parts).not.toContain('不使用知识库');
    expect(parts).not.toContain('已关闭检索');
    expect(parts).toContain('全部知识库');
    expect(parts).toContain("pickedCount === 0 ? '未选择'");
  });
});

describe('回答头显示检索范围', () => {
  it('按引用分块统计库数与分块数', () => {
    const citations = [
      { kb_id: 'kb-a' },
      { kb_id: 'kb-a' },
      { kb_id: 'kb-b' },
    ];
    expect(resolveRetrievalScope(citations)).toEqual({
      kbCount: 2,
      chunkCount: 3,
      label: '2 个知识库 · 3 条分块',
    });
  });

  it('单库单块也给出可读范围，无引用时不渲染', () => {
    expect(resolveRetrievalScope([{ kb_id: 'kb-a' }])?.label).toBe('1 个知识库 · 1 条分块');
    expect(resolveRetrievalScope([])).toBeNull();
  });

  it('会话页把范围徽标挂在回答依据标题行', async () => {
    const chat = await read('src/app/(app)/chat/[id]/chat_client.tsx');
    const css = await read('src/app/globals.css');
    expect(chat).toContain('resolveRetrievalScope');
    expect(chat).toContain('className="thinking-scope"');
    expect(css).toContain('.thinking-head .thinking-scope');
  });
});
