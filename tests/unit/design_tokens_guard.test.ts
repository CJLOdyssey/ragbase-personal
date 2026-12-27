import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseTokens } from '../../scripts/generate_tokens.mjs';

/**
 * 设计令牌守卫。
 *
 * 三条断言语义（对应界面验收口径「只引语义令牌、不写字面值」）：
 * 1. `docs/design_tokens.json` 登记簿必须与 `src/app/globals.css` 的令牌块逐项一致；
 * 2. 每个令牌都必须有深色覆盖，不允许浅色有、深色漏；
 * 3. 字面色值按文件冻结基线：白名单外的文件出现任何十六进制色值即失败，
 *    白名单内文件的数量不得超过基线——新增色值必须先进令牌，不能直接写死。
 *
 * 基线冻结点：2026-12-27（收敛前存量）。存量收敛为 0 后把 HEX_BASELINE 清空即可。
 */

const HEX = /#[0-9a-fA-F]{3,8}\b/g;

/** 存量白名单 + 每个文件允许出现的十六进制色值个数上限（只许减，不许增）。 */
const HEX_BASELINE: Record<string, number> = {
  // 令牌定义文件本身允许写色值（这是令牌的来源）
  'src/app/globals.css': 242,
  // 以下为待收敛存量：组件内联色值 / 品牌位图常量
  'src/app/(app)/knowledge-bases/[id]/knowledge_base_detail_client.tsx': 31,
  'src/app/(app)/knowledge-items/[id]/knowledge_item_detail_client.tsx': 7,
  'src/app/(auth)/auth.module.css': 19,
  'src/components/icons.tsx': 5,
  'src/lib/ui/provider_brand_glyphs.ts': 20,
};

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) collectSourceFiles(path, out);
    else if (/\.(css|tsx?|mjs)$/.test(entry.name)) out.push(path);
  }
  return out;
}

function countHex(text: string): number {
  return (text.match(HEX) ?? []).length;
}

describe('设计令牌单一来源', () => {
  it('docs/design_tokens.json 与 globals.css 令牌块逐项一致', () => {
    const css = readFileSync('src/app/globals.css', 'utf8');
    const parsed = parseTokens(css);
    const registered = JSON.parse(readFileSync('docs/design_tokens.json', 'utf8')) as {
      tokens: Record<string, { light: string | null; dark: string | null }>;
    };
    const diffs: string[] = [];
    const names = new Set([...Object.keys(registered.tokens), ...Object.keys(parsed.tokens)]);
    for (const name of names) {
      const a = registered.tokens[name];
      const b = parsed.tokens[name];
      if (!a) diffs.push(`${name} 未登记`);
      else if (!b) diffs.push(`${name} 已从 CSS 删除但仍在登记簿`);
      else if (a.light !== b.light || a.dark !== b.dark) diffs.push(`${name} 值与 CSS 不一致`);
    }
    expect(diffs, `登记簿与 CSS 不一致：\n${diffs.slice(0, 10).join('\n')}`).toEqual([]);
  });

  it('每个令牌都有深色覆盖', () => {
    const css = readFileSync('src/app/globals.css', 'utf8');
    const { lightCount, darkCount, tokens } = parseTokens(css);
    expect(lightCount).toBeGreaterThan(20);
    const missing = Object.entries(tokens)
      .filter(([, v]) => v.light !== null && v.dark === null)
      .map(([name]) => name);
    expect(missing, `浅色有、深色缺：${missing.join(', ')}`).toEqual([]);
    expect(darkCount).toBeGreaterThan(20);
  });

  it('字面色值不得新增（白名单外为 0，白名单内不超过基线）', () => {
    const offenders: string[] = [];
    for (const path of collectSourceFiles('src')) {
      const count = countHex(readFileSync(path, 'utf8'));
      const limit = HEX_BASELINE[path];
      if (limit === undefined && count > 0)
        offenders.push(`${path}：新增 ${count} 处字面色值，应先进令牌`);
      if (limit !== undefined && count > limit)
        offenders.push(`${path}：${count} 处超过基线 ${limit}`);
    }
    expect(offenders, `字面色值违规：\n${offenders.join('\n')}`).toEqual([]);
  });
});
