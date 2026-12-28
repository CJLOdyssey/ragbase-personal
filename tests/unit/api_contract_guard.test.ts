import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * API 契约守卫（ADR-0063）。
 *
 * 目的：`docs/api/api_contract.yaml` 自称「路径/字段/状态码以此为准」，但此前没有任何
 * 工具读它，实测已漂移 4 条（`chunks/export`、两处 `references`、`usage/report`）。
 * 两条断言把漂移变成红灯：
 * 1. 实现里存在的每个 route 路径 + HTTP 方法，契约必须登记；
 * 2. 契约里登记的每个路径 + 方法，实现必须存在。
 *
 * 归一化规则：`/api/v1` 前缀去掉（OpenAPI `servers` 已声明），组路由 `(app)` 去掉，
 * 动态段 `[id]` 与 `{id}` 统一成 `{x}` 再比对，避免命名风格差异误报。
 */

const ROOT = process.cwd();
const CONTRACT = 'docs/api/api_contract.yaml';
const METHOD_RE = /export\s+(?:async\s+)?function\s+(GET|POST|PATCH|PUT|DELETE|HEAD|OPTIONS)\b/g;
const METHOD_CONST_RE = /export\s+const\s+(GET|POST|PATCH|PUT|DELETE|HEAD|OPTIONS)\s*=/g;

function normPath(raw: string): string {
  const cleaned = raw
    .replace(/^\/api/, '')
    .replace(/^\/v1(?=\/|$)/, '')
    .replace(/\/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '{x}')
    .replace(/\{[^}]*\}/g, '{x}')
    .replace(/\/+$/, '');
  return cleaned === '' ? '/' : cleaned;
}

function walkRoutes(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walkRoutes(path, out);
    else if (entry.name === 'route.ts') out.push(path);
  }
  return out;
}

/** 实现侧：路径 → 已导出的 HTTP 方法集合（小写）。 */
function implementedRoutes(): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const file of walkRoutes(join(ROOT, 'src/app/api'))) {
    const rel = relative(join(ROOT, 'src/app/api'), file).replace(/\/route\.ts$/, '');
    const key = normPath(`/${rel}`);
    const text = readFileSync(file, 'utf8');
    const methods = new Set<string>();
    for (const re of [METHOD_RE, METHOD_CONST_RE]) {
      for (const m of text.matchAll(re)) {
        if (m[1]) methods.add(m[1].toLowerCase());
      }
    }
    map.set(key, methods);
  }
  return map;
}

/** 契约侧：只扫描 `paths:` 段内的路径与紧随其后的方法键。 */
function contractRoutes(): Map<string, Set<string>> {
  const text = readFileSync(join(ROOT, CONTRACT), 'utf8');
  const start = text.indexOf('\npaths:');
  const rest = start === -1 ? text : text.slice(start + 1);
  const end = rest.search(/\ncomponents:/);
  const block = end === -1 ? rest : rest.slice(0, end);

  const map = new Map<string, Set<string>>();
  let current: string | null = null;
  for (const line of block.split('\n')) {
    const pathMatch = /^ {2}(\/[^\s:]*):\s*$/.exec(line);
    if (pathMatch?.[1]) {
      current = normPath(pathMatch[1]);
      map.set(current, new Set());
      continue;
    }
    const methodMatch = /^ {4}([a-z]+):\s*$/.exec(line);
    if (methodMatch?.[1] && current) {
      const verb = methodMatch[1];
      if (['get', 'post', 'patch', 'put', 'delete', 'head', 'options'].includes(verb)) {
        map.get(current)?.add(verb);
      }
    }
  }
  return map;
}

function describeDiff(
  title: string,
  impl: Map<string, Set<string>>,
  contract: Map<string, Set<string>>,
): string[] {
  const problems: string[] = [];
  for (const [path, implMethods] of impl) {
    const contractMethods = contract.get(path);
    if (!contractMethods) {
      problems.push(`${title}：实现有 ${path}，契约未登记`);
      continue;
    }
    for (const verb of implMethods) {
      if (!contractMethods.has(verb))
        problems.push(`${title}：实现有 ${verb.toUpperCase()} ${path}，契约未登记该方法`);
    }
  }
  for (const [path, contractMethods] of contract) {
    const implMethods = impl.get(path);
    if (!implMethods) {
      problems.push(`${title}：契约登记 ${path}，实现无此路由`);
      continue;
    }
    for (const verb of contractMethods) {
      if (!implMethods.has(verb))
        problems.push(`${title}：契约登记 ${verb.toUpperCase()} ${path}，实现无该方法`);
    }
  }
  return problems;
}

describe('API 契约与实现一致', () => {
  it('实现路由与契约路径/方法双向一致', () => {
    const impl = implementedRoutes();
    const contract = contractRoutes();
    expect(contract.size, `${CONTRACT} 未解析到任何路径，检查 paths: 段格式`).toBeGreaterThan(0);

    const problems = describeDiff('漂移', impl, contract);
    expect(problems, `新增/删除/改方法后必须同步 ${CONTRACT}：\n${problems.join('\n')}`).toEqual(
      [],
    );
  });

  it('契约声明的路径都归一化到了实现（防前缀写错）', () => {
    const impl = implementedRoutes();
    const contract = contractRoutes();
    const withApiPrefix = [...contract.keys()].filter((path) => path.startsWith('/api/'));
    expect(
      withApiPrefix,
      `paths: 段内的路径不应带 /api/v1 前缀（servers 已声明），归一化后会重复：\n${withApiPrefix.join('\n')}`,
    ).toEqual([]);
    expect(impl.size, '实现侧未扫描到任何 route.ts').toBeGreaterThan(0);
  });
});

/** 契约 components.schemas 下某个 schema 的顶层字段名。 */
function contractSchemaFields(name: string): string[] {
  const text = readFileSync(join(ROOT, CONTRACT), 'utf8');
  const start = text.indexOf(`\n    ${name}:\n`);
  if (start === -1) throw new Error(`${CONTRACT} 未找到 schema ${name}`);
  const rest = text.slice(start + 1);
  const end = rest.search(/\n {4}[A-Za-z][A-Za-z0-9_]*:\n/);
  const block = end === -1 ? rest : rest.slice(0, end);
  const fields: string[] = [];
  for (const line of block.split('\n')) {
    const match = /^ {8}([a-z][a-z0-9_]*):\s*$/.exec(line);
    if (match?.[1]) fields.push(match[1]);
  }
  return fields;
}

/** TypeScript 接口顶层字段名（只认两个空格缩进、冒号结尾的简单字段）。 */
function interfaceFields(file: string, name: string): string[] {
  const text = readFileSync(join(ROOT, file), 'utf8');
  const start = text.indexOf(`export interface ${name} {`);
  if (start === -1) throw new Error(`${file} 未找到 interface ${name}`);
  const rest = text.slice(start);
  const end = rest.indexOf('\n}');
  const block = end === -1 ? rest : rest.slice(0, end);
  const fields: string[] = [];
  for (const line of block.split('\n')) {
    const match = /^ {2}([a-z][a-z0-9_]*)\??:/.exec(line);
    if (match?.[1]) fields.push(match[1]);
  }
  return fields;
}

describe('检索日志契约字段与实现一致', () => {
  it('RetrievalLog 契约字段与 RetrievalLogDto 双向一致（含 rerank / query-rewrite 字段）', () => {
    const contractFields = contractSchemaFields('RetrievalLog');
    const implFields = interfaceFields('src/lib/retrieval/logs.ts', 'RetrievalLogDto');
    expect(contractFields.length, 'RetrievalLog schema 未解析到字段').toBeGreaterThan(0);
    expect(implFields.length, 'RetrievalLogDto 未解析到字段').toBeGreaterThan(0);

    const missingInContract = implFields.filter((field) => !contractFields.includes(field));
    const missingInImpl = contractFields.filter((field) => !implFields.includes(field));
    const problems: string[] = [];
    if (missingInContract.length > 0) {
      problems.push(`实现有字段但契约缺：${missingInContract.join(', ')}`);
    }
    if (missingInImpl.length > 0) {
      problems.push(`契约有字段但实现未返回：${missingInImpl.join(', ')}`);
    }
    expect(problems, problems.join('\n')).toEqual([]);

    // 批次 8 遗留：重排与多轮改写的观测字段必须在契约里，防止被后续编辑误删。
    expect(contractFields).toEqual(expect.arrayContaining(['rewritten_query', 'rerank_enabled']));
    expect(implFields).toEqual(expect.arrayContaining(['rewritten_query', 'rerank_enabled']));
  });
});
