import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MODEL_ENDPOINT_TYPES } from '@/lib/model/endpoints';
import { RETRIEVAL_SETTINGS_FIELDS } from '@/lib/settings/retrieval';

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
    const match = /^ {8}([A-Za-z][A-Za-z0-9_]*):\s*$/.exec(line);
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
    const match = /^ {2}([A-Za-z][A-Za-z0-9_]*)\??:/.exec(line);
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

/** 契约 paths 段内某个路径 + 方法的操作块（含缩进原文）。 */
function contractOperationBlock(path: string, verb: string): string {
  const lines = readFileSync(join(ROOT, CONTRACT), 'utf8').split('\n');
  const pathIndex = lines.indexOf(`  ${path}:`);
  if (pathIndex === -1) throw new Error(`${CONTRACT} 未找到路径 ${path}`);
  let verbIndex = -1;
  for (let index = pathIndex + 1; index < lines.length; index += 1) {
    if (/^ {2}\S/.test(lines[index] ?? '')) break;
    if (lines[index] === `    ${verb}:`) {
      verbIndex = index;
      break;
    }
  }
  if (verbIndex === -1) throw new Error(`${CONTRACT} 未找到 ${verb.toUpperCase()} ${path}`);
  let end = lines.length;
  for (let index = verbIndex + 1; index < lines.length; index += 1) {
    if (/^ {4}[a-z]+:\s*$/.test(lines[index] ?? '') || /^ {2}\S/.test(lines[index] ?? '')) {
      end = index;
      break;
    }
  }
  return lines.slice(verbIndex, end).join('\n');
}

describe('资料标签后端残留与契约同步', () => {
  it('两处资料列表契约不再声明 tag 查询参数', () => {
    for (const path of ['/knowledge-bases/{kbId}/documents', '/documents']) {
      const block = contractOperationBlock(path, 'get');
      expect(block, `${CONTRACT} 的 GET ${path} 仍声明 tag 查询参数`).not.toMatch(
        /^\s+- name: tag\s*$/m,
      );
    }
  });

  it('批量操作契约与实现仅允许 delete/move，且不再接受 tags 字段', () => {
    const block = contractOperationBlock('/documents/batch', 'post');
    const actionEnum = /action:\s*\n\s+type: string\s*\n\s+enum: \[([^\]]+)\]/.exec(block);
    expect(
      actionEnum?.[1]?.split(',').map((value) => value.trim()),
      'POST /documents/batch 的 action 枚举应仅为 delete/move',
    ).toEqual(['delete', 'move']);
    expect(block, 'POST /documents/batch 契约仍声明 tags 字段').not.toMatch(/^\s+tags:\s*$/m);

    const validation = readFileSync(join(ROOT, 'src/lib/ingestion/validation.ts'), 'utf8');
    const batchAction = /export type BatchAction =([^;]+);/.exec(validation)?.[1] ?? '';
    expect(batchAction.match(/'[^']+'/g)).toEqual(["'delete'", "'move'"]);
    const listFields = interfaceFields('src/lib/ingestion/validation.ts', 'DocumentListQuery');
    expect(listFields, 'DocumentListQuery 不应再包含 tag 字段').not.toContain('tag');
    const batchFields = interfaceFields('src/lib/ingestion/validation.ts', 'BatchDocumentInput');
    expect(batchFields, 'BatchDocumentInput 不应再包含 tags 字段').not.toContain('tags');
  });

  it('输出合规拦截错误码已登记到错误码目录、实现与契约', () => {
    const apiDoc = readFileSync(join(ROOT, 'docs/api/api.md'), 'utf8');
    const errors = readFileSync(join(ROOT, 'src/lib/errors/app_error.ts'), 'utf8');
    const contract = readFileSync(join(ROOT, CONTRACT), 'utf8');
    expect(apiDoc).toMatch(/^\|\s*`OUTPUT_COMPLIANCE_BLOCKED`\s*\|/m);
    expect(errors).toContain("'OUTPUT_COMPLIANCE_BLOCKED'");
    expect(contract).toContain('OUTPUT_COMPLIANCE_BLOCKED');
  });
});

describe('模型类型枚举契约与实现一致', () => {
  it('契约中的 model_type 枚举包含 rerank 且与后端 ModelType 对齐', () => {
    const validation = readFileSync(join(ROOT, 'src/lib/model/validation.ts'), 'utf8');
    const modelType = /export type ModelType =([^;]+);/.exec(validation)?.[1] ?? '';
    expect(modelType.match(/'[^']+'/g)).toEqual(["'chat'", "'embedding'", "'image'", "'rerank'"]);
    const contract = readFileSync(join(ROOT, CONTRACT), 'utf8');
    const fullEnums = contract.match(/enum: \[chat, embedding, image, rerank\]/g) ?? [];
    expect(fullEnums.length, 'Model 与创建模型请求都应声明四种模型类型').toBeGreaterThanOrEqual(2);
    expect(contract).toContain('enum: [chat, embedding, rerank]');
  });
});

describe('应用级检索配置契约与实现一致', () => {
  it('RetrievalSettings / RetrievalSettingsUpdate 字段与实现及更新白名单双向一致', () => {
    const expected = [...RETRIEVAL_SETTINGS_FIELDS];
    const contractFields = contractSchemaFields('RetrievalSettings');
    const updateFields = contractSchemaFields('RetrievalSettingsUpdate');
    const dtoFields = interfaceFields('src/lib/settings/retrieval.ts', 'RetrievalSettingsDto');
    expect(contractFields).toEqual(expected);
    expect(updateFields).toEqual(expected);
    expect(dtoFields).toEqual(expected);
  });

  it('GET/PATCH /settings/retrieval 契约双向存在，且不新增前端检索设置页', () => {
    const getBlock = contractOperationBlock('/settings/retrieval', 'get');
    expect(getBlock).toContain("$ref: '#/components/schemas/RetrievalSettings'");
    const patchBlock = contractOperationBlock('/settings/retrieval', 'patch');
    expect(patchBlock).toContain("$ref: '#/components/schemas/RetrievalSettingsUpdate'");
    expect(patchBlock).toContain('VALIDATION_FAILED');
    expect(patchBlock).toContain('MODEL_CONFIG_INVALID');
    expect(existsSync(join(ROOT, 'src/app/(app)/settings/retrieval'))).toBe(false);
    expect(existsSync(join(ROOT, 'src/app/(app)/settings/retrieval/page.tsx'))).toBe(false);
  });
});

describe('模型服务多端点契约与实现一致', () => {
  it('ModelServiceEndpoint 契约字段与 ModelServiceEndpointDto 双向一致', () => {
    const contractFields = contractSchemaFields('ModelServiceEndpoint');
    const implFields = interfaceFields('src/lib/model/validation.ts', 'ModelServiceEndpointDto');
    expect(contractFields).toEqual([
      'id',
      'type',
      'base_url',
      'is_default_chat',
      'created_at',
      'updated_at',
    ]);
    expect(implFields).toEqual(contractFields);
  });

  it('ModelService 契约字段与 DTO 双向一致，且不再暴露 base_url / interface_type', () => {
    const contractFields = contractSchemaFields('ModelService');
    const implFields = interfaceFields('src/lib/model/validation.ts', 'ModelServiceDto');
    expect(contractFields.length).toBeGreaterThan(0);
    expect(implFields.length).toBeGreaterThan(0);
    expect(contractFields).not.toContain('base_url');
    expect(contractFields).not.toContain('interface_type');
    expect(implFields).not.toContain('base_url');
    expect(implFields).not.toContain('interface_type');
    expect(contractFields).toContain('endpoints');
    expect(implFields).toContain('endpoints');

    const problems: string[] = [];
    const missingInContract = implFields.filter((field) => !contractFields.includes(field));
    const missingInImpl = contractFields.filter((field) => !implFields.includes(field));
    if (missingInContract.length > 0)
      problems.push(`实现有字段但契约缺：${missingInContract.join(', ')}`);
    if (missingInImpl.length > 0)
      problems.push(`契约有字段但实现未返回：${missingInImpl.join(', ')}`);
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('端点类型枚举与领域常量一致，契约不再出现 interface_type 三选一', () => {
    expect(MODEL_ENDPOINT_TYPES).toEqual([
      'openai-chat',
      'openai-responses',
      'anthropic',
      'gemini',
      'image-gen',
      'image-edit',
    ]);
    const contract = readFileSync(join(ROOT, CONTRACT), 'utf8');
    const enumText = `enum: [${MODEL_ENDPOINT_TYPES.join(', ')}]`;
    const occurrences = contract.split(enumText).length - 1;
    expect(occurrences, '端点契约 schema 应同时声明响应端点与输入端点枚举').toBeGreaterThanOrEqual(
      2,
    );
    expect(contract).not.toMatch(/^\s+interface_type:\s*$/m);
    expect(contract).not.toContain('enum: [openai, anthropic, custom]');
    expect(contract).not.toContain('interface_type');
    const validation = readFileSync(join(ROOT, 'src/lib/model/validation.ts'), 'utf8');
    expect(validation).toContain('MODEL_ENDPOINT_TYPES');
    expect(validation).not.toContain('interface_type');
    expect(validation).not.toContain('interfaceType');
  });

  it('创建与更新服务契约声明 endpoints、移除 interface_type，并与校验白名单一致', () => {
    const postBlock = contractOperationBlock('/model-services', 'post');
    const patchBlock = contractOperationBlock('/model-services/{id}', 'patch');
    expect(postBlock).toContain('endpoints');
    expect(patchBlock).toContain('endpoints');
    expect(postBlock).not.toContain('interface_type');
    expect(patchBlock).not.toContain('interface_type');
    const postSchemaFields =
      /endpoints:\s*\n\s+type: array\s*\n[\s\S]*?items:\s*\n\s+\$ref: '#\/components\/schemas\/ModelServiceEndpointInput'/.test(
        postBlock,
      );
    expect(
      postSchemaFields,
      'POST /model-services 请求体应引用 ModelServiceEndpointInput 数组',
    ).toBe(true);
    const validation = readFileSync(join(ROOT, 'src/lib/model/validation.ts'), 'utf8');
    const configFieldsBlock =
      /const MODEL_CONFIG_FIELDS = new Set\(\[([\s\S]*?)\]\)/.exec(validation)?.[1] ?? '';
    expect(configFieldsBlock).toContain("'endpoints'");
    expect(configFieldsBlock).not.toContain("'interface_type'");
    expect(interfaceFields('src/lib/model/validation.ts', 'CreateModelServiceInput')).toContain(
      'endpoints',
    );
    expect(interfaceFields('src/lib/model/validation.ts', 'UpdateModelServicePatch')).toEqual(
      expect.arrayContaining(['endpoints', 'base_url']),
    );
  });

  it('拉取模型与连接测试契约声明端点路由且不含旧接口类型话术', () => {
    const fetchBlock = contractOperationBlock('/model-services/{id}/fetch-models', 'post');
    expect(fetchBlock).toContain('OpenAI Chat 端点');
    expect(fetchBlock).toContain('MODEL_CONFIG_INVALID');
    const testBlock = contractOperationBlock('/model-services/{id}/test', 'post');
    expect(testBlock).toContain('默认对话端点');
    expect(testBlock).toContain('暂未接入协议适配');
    expect(testBlock).toContain('MODEL_CONFIG_INVALID');
    expect(testBlock).not.toContain('接口类型不支持');
    expect(fetchBlock).not.toContain('接口类型');
    const contract = readFileSync(join(ROOT, CONTRACT), 'utf8');
    expect(contract).not.toContain('尚未配置密钥或接口类型不支持');
  });
});
