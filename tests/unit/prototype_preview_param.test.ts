import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 主原型参数化单模块预览（?pv=<key>）守卫。
 *
 * 该层完全追加在主原型末尾/头部（不改已有视图代码），因此用静态断言锁住不变量：
 * 1. `#v45PvConfig` 模块表可解析，8 个 key 的 default 必须满足 allow 正则；
 * 2. `#v45PvPreview` 必须是主原型最后一个脚本块（后续追加脚本会绕过路由守门）；
 * 3. `#v45PvPre` 注册早于 v12 路由（hash 改道先于 v12 读取）；
 * 4. `#v45-pv-style` 的每条选择器都挂在 `html[data-pv…]` 上（无 pv 时不影响全量原型）；
 * 5. 派生脚本不再注入锁定脚本（无 MutationObserver / preview-lock-style），只生成跳转壳；
 * 6. 只读切片沿用 `data-pv="model-service"` 样式锁。
 */

const ROOT = process.cwd();
const proto = readFileSync(resolve(ROOT, 'docs/prototype/ragbase_personal.html'), 'utf8');
const builder = readFileSync(resolve(ROOT, 'scripts/build_module_preview.py'), 'utf8');
const slice = readFileSync(
  resolve(ROOT, 'docs/prototype/slices/model_service_provider.html'),
  'utf8',
);

const KEYS = [
  'knowledge-base',
  'model-service',
  'chat',
  'settings',
  'usage',
  'auth',
  'site-config',
  'about-legal',
];

function config(): Record<string, { out: string; title: string; default: string; allow: string }> {
  const m = /<script id="v45PvConfig" type="application\/json">\s*(\{[\s\S]*?\})\s*<\/script>/.exec(
    proto,
  );
  expect(m, '主原型缺少 #v45PvConfig').toBeTruthy();
  return JSON.parse(m?.[1] ?? '{}') as Record<
    string,
    { out: string; title: string; default: string; allow: string }
  >;
}

describe('主原型 ?pv= 参数化单模块预览', () => {
  it('模块表 8 个 key 齐全，default 满足 allow 正则且 out 不重复', () => {
    const mods = config();
    expect(Object.keys(mods)).toEqual(KEYS);
    for (const key of KEYS) {
      const cfg = mods[key]!;
      expect(cfg.out, key).toMatch(/^[a-z0-9_]+_only\.html$/);
      expect(cfg.title, key).toContain('单模块预览');
      expect(
        new RegExp(cfg.allow).test(cfg.default),
        `${key} default ${cfg.default} 不满足 allow ${cfg.allow}`,
      ).toBe(true);
    }
    expect(new Set(KEYS.map((k) => mods[k]!.out)).size).toBe(KEYS.length);
  });

  it('#v45PvPreview 是主原型最后一个脚本块', () => {
    const tag = '<script id="v45PvPreview">';
    const idx = proto.indexOf(tag);
    expect(idx, '缺少 #v45PvPreview').toBeGreaterThan(-1);
    const end = proto.indexOf('</script>', idx) + '</script>'.length;
    expect(proto.slice(end)).not.toContain('<script');
  });

  it('#v45PvPre 在 v12 路由脚本之前解析并注册 hash 改道', () => {
    const pre = proto.indexOf('<script id="v45PvPre">');
    const router = proto.indexOf('<script id="v12Router">');
    expect(pre).toBeGreaterThan(-1);
    expect(router).toBeGreaterThan(-1);
    expect(pre).toBeLessThan(router);
    const preBlock = proto.slice(pre, proto.indexOf('</script>', pre));
    expect(preBlock).toContain("addEventListener('hashchange'");
    expect(preBlock).toContain('replaceState');
    expect(preBlock).toContain('setAttribute');
  });

  it('#v45-pv-style 的选择器全部限定在 html[data-pv] 下（无 pv 不影响全量原型）', () => {
    const m = /<style id="v45-pv-style">([\s\S]*?)<\/style>/.exec(proto);
    expect(m, '缺少 #v45-pv-style').toBeTruthy();
    const css = m![1]!.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) {
      for (const sel of r[1]!
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)) {
        expect(sel, `选择器必须挂在 html[data-pv] 下: ${sel}`).toContain('html[data-pv=');
      }
    }
  });

  it('派生脚本只生成跳转入口，不再注入锁定脚本', () => {
    expect(builder).toContain('v45PvConfig');
    expect(builder).toContain('location.replace');
    expect(builder).not.toContain('MutationObserver');
    expect(builder).not.toContain('preview-lock-style');
    expect(builder).not.toContain('build_inject');
    expect(builder).not.toContain('SRC.write_text');
  });

  it('只读切片沿用 data-pv="model-service" 样式锁且不带 v45 守门脚本', () => {
    expect(slice).toContain('data-pv="model-service"');
    expect(slice).not.toContain('<script id="v45PvPreview">');
    expect(slice).not.toContain('<script id="v45PvPre">');
  });

  it('只读切片记录的源原型 sha256 与当前主原型一致（过期须重跑导出脚本）', () => {
    const sha = createHash('sha256')
      .update(readFileSync(resolve(ROOT, 'docs/prototype/ragbase_personal.html')))
      .digest('hex');
    expect(slice).toContain(`source-sha256: ${sha}`);
  });
});
