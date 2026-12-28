#!/usr/bin/env node
/**
 * 设计令牌单一来源工具
 *
 * 模型：`docs/ui/design_tokens.json` 是**可编辑的令牌登记簿（源）**，
 * `src/app/globals.css` 的 `:root`（浅色）与 `:root[data-theme='dark']`（深色）
 * 两个块里的 `--color-*` 声明是它的**生成产物**。
 *
 * 三个动作：
 *   node scripts/generate_tokens.mjs             # 采样式：从 CSS 解析并写入 JSON
 *   node scripts/generate_tokens.mjs --write-css # 生成式：按 JSON 改写 CSS 里的令牌值
 *   node scripts/generate_tokens.mjs --check     # 校验：双向一致 + 生成幂等
 *
 * 生成策略刻意"原地改值"：只替换同名令牌的值，不重排顺序、不删除分组注释，
 * 因此重复执行幂等、零渲染变化。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const CSS_PATH = resolve(ROOT, 'src/app/globals.css');
const JSON_PATH = resolve(ROOT, 'docs/ui/design_tokens.json');

const LIGHT_START = /^\s*:root\s*\{\s*$/;
const DARK_START = /^\s*:root\[data-theme='dark'\]\s*\{\s*$/;
const TOKEN_LINE = /^(\s*)--color-([a-z0-9-]+):\s*(.+?);\s*$/;

/** 解析一个令牌块：从起始行后逐行取 `--color-*: value;`，遇首个 `}` 结束。 */
function parseBlock(lines, startIndex) {
  const out = [];
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^\s{0,4}\}/.test(line)) break;
    const m = line.match(TOKEN_LINE);
    if (m) out.push({ name: `color-${m[2]}`, value: m[3], line: i, indent: m[1] });
  }
  return out;
}

function locateBlocks(lines) {
  const lightStart = lines.findIndex((l) => LIGHT_START.test(l));
  const darkStart = lines.findIndex((l) => DARK_START.test(l));
  if (lightStart < 0) throw new Error('未找到浅色令牌块 :root {');
  if (darkStart < 0) throw new Error("未找到深色令牌块 :root[data-theme='dark'] {");
  return { lightStart, darkStart };
}

export function parseTokens(cssText) {
  const lines = cssText.split('\n');
  const { lightStart, darkStart } = locateBlocks(lines);
  const light = parseBlock(lines, lightStart);
  const dark = parseBlock(lines, darkStart);
  const order = [...light.map((t) => t.name), ...dark.map((t) => t.name)];
  const tokens = {};
  for (const name of order) {
    if (tokens[name]) continue;
    tokens[name] = {
      light: light.find((t) => t.name === name)?.value ?? null,
      dark: dark.find((t) => t.name === name)?.value ?? null,
    };
  }
  return { lightCount: light.length, darkCount: dark.length, tokens };
}

/**
 * 按登记簿改写 CSS 文本，返回 { text, changes, missingInCss }。
 * 幂等：值相同则不动；顺序与注释保持不变。
 */
function applyRegistry(cssText, registry) {
  const lines = cssText.split('\n');
  const { lightStart, darkStart } = locateBlocks(lines);
  const changes = [];
  const missingInCss = [];
  const targets = [
    { start: lightStart, field: 'light', label: 'light' },
    { start: darkStart, field: 'dark', label: 'dark' },
  ];
  for (const target of targets) {
    const present = parseBlock(lines, target.start);
    for (const [name, value] of Object.entries(registry.tokens ?? {})) {
      const want = value?.[target.field];
      if (want === null || want === undefined) continue;
      const hit = present.find((t) => t.name === name);
      if (!hit) {
        missingInCss.push(`${target.label}:${name}`);
        continue;
      }
      if (hit.value !== want) {
        lines[hit.line] = `${hit.indent}--${name}: ${want};`;
        changes.push(`${target.label}:${name} ${hit.value} → ${want}`);
      }
    }
  }
  return { changes, missingInCss, text: lines.join('\n') };
}

function bootstrap() {
  const css = readFileSync(CSS_PATH, 'utf8');
  const parsed = parseTokens(css);
  const doc = {
    schemaVersion: 2,
    registry: 'docs/ui/design_tokens.json',
    generatedInto: 'src/app/globals.css',
    rule: '色值只允许出现在令牌定义文件与品牌位图常量中；改色只改本文件再跑 --write-css。',
    counts: { light: parsed.lightCount, dark: parsed.darkCount },
    tokens: parsed.tokens,
  };
  writeFileSync(JSON_PATH, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(
    `✓ 已从 CSS 采样式写入 ${JSON_PATH}（浅色 ${parsed.lightCount} / 深色 ${parsed.darkCount}）`,
  );
}

function main() {
  const check = process.argv.includes('--check');
  const writeCss = process.argv.includes('--write-css');

  if (!check && !writeCss) {
    bootstrap();
    return;
  }

  let registry;
  try {
    registry = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
  } catch {
    console.error(`✗ ${JSON_PATH} 不存在或无法解析，先跑 node scripts/generate_tokens.mjs`);
    process.exit(1);
  }

  const css = readFileSync(CSS_PATH, 'utf8');
  const { text, changes, missingInCss } = applyRegistry(css, registry);

  if (missingInCss.length > 0) {
    console.error(
      `✗ 登记簿有 ${missingInCss.length} 个令牌在 CSS 中不存在：${missingInCss.slice(0, 10).join(', ')}`,
    );
    console.error('  先在对应块补同名令牌，或在登记簿里删除该令牌。');
    process.exit(1);
  }

  if (writeCss) {
    if (changes.length === 0) {
      console.log('✓ CSS 已与登记簿一致，无需改动');
      return;
    }
    writeFileSync(CSS_PATH, text);
    console.log(`✓ 已按登记簿改写 CSS，共 ${changes.length} 处：`);
    for (const c of changes.slice(0, 20)) console.log(`  - ${c}`);
    return;
  }

  const parsed = parseTokens(css);
  const unregistered = Object.keys(parsed.tokens).filter((name) => !(registry.tokens ?? {})[name]);
  if (changes.length > 0 || unregistered.length > 0) {
    console.error('✗ 登记簿与 globals.css 不一致：');
    for (const c of changes.slice(0, 20)) console.error(`  - 待生成：${c}`);
    for (const name of unregistered.slice(0, 20))
      console.error(`  - CSS 有但登记簿没有：${name}（先跑采样式写入）`);
    console.error(
      '  修复：改 docs/ui/design_tokens.json 后跑 node scripts/generate_tokens.mjs --write-css。',
    );
    process.exit(1);
  }
  console.log(`✓ 令牌一致且生成幂等（浅色 ${parsed.lightCount} / 深色 ${parsed.darkCount}）`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
