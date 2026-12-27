#!/usr/bin/env node
/**
 * 设计令牌单一来源工具（第一阶段：登记 + 一致性自检）
 *
 * 现状：色值目前写在 `src/app/globals.css` 的 `:root`（浅色）与
 * `:root[data-theme='dark']`（深色）两个令牌块里，其他文件不应再出现字面色值。
 * 本脚本把这两个块解析成 `docs/design_tokens.json`（令牌登记簿），并提供
 * `--check` 校验登记簿与 CSS 是否一致，避免"CSS 改了、登记簿和色板文档没跟上"。
 *
 * 用法：
 *   node scripts/generate_tokens.mjs          # 生成/更新 docs/design_tokens.json
 *   node scripts/generate_tokens.mjs --check  # 只校验，不一致退出码 1
 *
 * 第二阶段（改值由 JSON 反向生成 CSS 变量）需要本地 build 验证后再做，
 * 本阶段保持零渲染改动：CSS 是运行时唯一真值，JSON 是登记与自检产物。
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const ROOT = process.cwd();
const CSS_PATH = resolve(ROOT, 'src/app/globals.css');
const JSON_PATH = resolve(ROOT, 'docs/design_tokens.json');

/** 解析一个令牌块：从起始行后逐行取 `--color-*: value;`，遇首行以 `}` 开头结束。 */
function parseBlock(lines, startIndex) {
  const out = {};
  for (let i = startIndex + 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^\s*\}/.test(line)) break;
    const m = line.match(/^\s*--color-([a-z0-9-]+):\s*(.+?);\s*$/);
    if (m) out[`color-${m[1]}`] = m[2];
  }
  return out;
}

export function parseTokens(cssText) {
  const lines = cssText.split('\n');
  const lightStart = lines.findIndex((l) => /^\s*:root\s*\{\s*$/.test(l));
  const darkStart = lines.findIndex((l) => /^\s*:root\[data-theme='dark'\]\s*\{\s*$/.test(l));
  if (lightStart < 0) throw new Error('未找到浅色令牌块 :root {');
  if (darkStart < 0) throw new Error("未找到深色令牌块 :root[data-theme='dark'] {");
  const light = parseBlock(lines, lightStart);
  const dark = parseBlock(lines, darkStart);
  const names = [...new Set([...Object.keys(light), ...Object.keys(dark)])].sort();
  const tokens = {};
  for (const name of names) {
    tokens[name] = { light: light[name] ?? null, dark: dark[name] ?? null };
  }
  return { lightCount: Object.keys(light).length, darkCount: Object.keys(dark).length, tokens };
}

function buildDocument() {
  const css = readFileSync(CSS_PATH, 'utf8');
  const parsed = parseTokens(css);
  return {
    schemaVersion: 1,
    source: 'src/app/globals.css',
    rule: '色值只允许出现在令牌文件与品牌位图常量中；禁止新增字面色值。',
    counts: { light: parsed.lightCount, dark: parsed.darkCount },
    tokens: parsed.tokens,
  };
}

function main() {
  const check = process.argv.includes('--check');
  const next = buildDocument();

  if (check) {
    let current;
    try {
      current = JSON.parse(readFileSync(JSON_PATH, 'utf8'));
    } catch {
      console.error(
        '✗ docs/design_tokens.json 不存在或无法解析，先跑 node scripts/generate_tokens.mjs',
      );
      process.exit(1);
    }
    const diffs = [];
    const names = new Set([...Object.keys(current.tokens ?? {}), ...Object.keys(next.tokens)]);
    for (const name of [...names].sort()) {
      const a = current.tokens?.[name] ?? {};
      const b = next.tokens[name] ?? {};
      if (a.light !== b.light || a.dark !== b.dark) {
        diffs.push(
          `${name}: json(${a.light ?? '—'} / ${a.dark ?? '—'}) ≠ css(${b.light ?? '—'} / ${b.dark ?? '—'})`,
        );
      }
    }
    if (diffs.length > 0) {
      console.error(`✗ 令牌登记簿与 globals.css 不一致（${diffs.length} 处）：`);
      for (const d of diffs.slice(0, 20)) console.error(`  - ${d}`);
      console.error('  修复：改完 CSS 后跑 node scripts/generate_tokens.mjs 同步登记簿。');
      process.exit(1);
    }
    console.log(
      `✓ 令牌登记簿与 globals.css 一致（浅色 ${next.counts.light} / 深色 ${next.counts.dark}）`,
    );
    return;
  }

  writeFileSync(JSON_PATH, `${JSON.stringify(next, null, 2)}\n`);
  console.log(
    `✓ 已写入 docs/design_tokens.json（浅色 ${next.counts.light} / 深色 ${next.counts.dark}）`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) main();
