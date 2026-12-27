#!/usr/bin/env node
/**
 * batch3 + batch4：API 契约与全路由扫描
 *
 * batch4（全路由契约）：从 `src/app` 推导页面/API 路由，逐个发真实请求，断言
 *   - 受保护页面未登录 → 3xx 且 Location 指向 /login
 *   - 公开页面（login/register/forgot/privacy/terms）→ 200
 *   - 受保护 API 未登录 → 401 且错误体含 code/message/request_id
 *   - 公开 API → 非 5xx
 *   - 提供登录 Cookie 时，受保护页面 → 200
 * batch3（KB/DOC/CHAT/设置/安全）：在 batch4 基础上补关键契约与安全头断言。
 *
 * 动态段（`:id`）无真实 ID 时标 skip 并写明原因，不伪造通过。
 *
 * 用法：
 *   BASE=https://ragbase.odopen.top node scripts/contract_sweep.mjs
 *   BASE=https://ragbase.odopen.top COOKIE_FILE=tmp/prod_cookie.txt node scripts/contract_sweep.mjs
 * 输出：output/test_execution_<date>/{contract_sweep.json,contract_sweep.md}
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const BASE = (process.env.BASE ?? 'https://ragbase.odopen.top').replace(/\/$/, '');
const COOKIE_FILE = process.env.COOKIE_FILE;
const COOKIE = normalizeCookie(
  process.env.COOKIE ?? (COOKIE_FILE ? readFileSync(COOKIE_FILE, 'utf8') : ''),
);
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 20000);

/**
 * 兼容三种输入：`name=value` 原始串、curl 的 Netscape cookie jar 文件（含 # 注释与 tab 字段）、空。
 * cookie jar 每行 7 列：domain / includeSubdomains / path / secure / expiry / name / value。
 */
function normalizeCookie(raw) {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  if (!trimmed.includes('\t')) return trimmed.replace(/\s*\n\s*/g, '; ');
  const pairs = [];
  for (const line of trimmed.split('\n')) {
    if (!line.includes('\t')) continue; // 纯注释/空行
    const cols = line.split('\t');
    if (cols.length >= 7 && cols[5]) pairs.push(`${cols[5].trim()}=${cols[6].trim()}`);
  }
  return pairs.join('; ');
}
const STAMP = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const OUT_DIR = `output/test_execution_${STAMP}`;

/** (auth) 路由组内的页面为公开页；其余页面默认受保护。 */
const PUBLIC_PAGES = new Set(['/login', '/register', '/forgot', '/privacy', '/terms']);
/** 登录入口页：已登录时应重定向离开，其余公开页登录后仍可访问。 */
const LOGIN_ENTRY_PAGES = new Set(['/login', '/register']);
/** 无需登录即可访问的 API。 */
const PUBLIC_APIS = new Set([
  '/api/v1/health',
  '/api/v1/site-config',
  '/api/v1/auth/login/password',
  '/api/v1/auth/email-code',
  '/api/v1/auth/register',
  '/api/v1/auth/verify',
  '/api/v1/auth/password-reset',
  '/api/v1/auth/password-reset/verify',
  '/api/v1/auth/logout',
]);

const results = [];
function rec(id, title, status, evidence) {
  results.push({ id, title, status, evidence });
  console.log(`[${status.toUpperCase()}] ${id} ${title} :: ${evidence}`);
}

function collectRoutes(dir, file, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) collectRoutes(path, file, out);
    else if (entry.name === file) {
      const route = `/${relative('src/app', dir)}`
        .replace(/\/\([^)]*\)/g, '')
        .replace(/\[([^\]]+)\]/g, ':$1')
        .replace(/^\//, '/');
      // route.ts 导出了哪些 HTTP 方法：用于按真实方法探测，避免把 405 当成未鉴权
      const source = readFileSync(path, 'utf8');
      const methods = [
        ...source.matchAll(
          /export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g,
        ),
      ].map((m) => m[1]);
      out.push({
        route: route === '/' ? '/' : route.replace(/\/$/, ''),
        methods: [...new Set(methods)],
      });
    }
  }
  return out;
}

async function request(path, init = {}) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const { noCookie = false, ...rest } = init;
  try {
    const res = await fetch(`${BASE}${path}`, {
      redirect: 'manual',
      signal: controller.signal,
      ...rest,
      headers: { ...rest.headers, ...(COOKIE && !noCookie ? { cookie: COOKIE } : {}) },
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, ms: Date.now() - started };
  } catch (error) {
    return { status: 0, headers: new Headers(), text: String(error), ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

const isDynamic = (route) => /:[.\w]/.test(route);

/**
 * 页面动态段 → 用哪类真实 id 替换 `:id`。
 * catch-all（`[...slug]`）没有单一资源语义，一律 skip 而不是拿 id 硬套。
 */
const PAGE_DYNAMIC_FIXTURES = {
  '/chat/:id': 'sessionIds',
  '/knowledge-bases/:id': 'kbIds',
  '/knowledge-bases/:id/import': 'kbIds',
  '/knowledge-items/:id': 'kbIds',
  '/knowledge-items/:id/reindex': 'kbIds',
};

/** 动态段路由 → 用哪类真实资源 id 替换 `:id`；只对 GET 做正向探测。 */
const DYNAMIC_FIXTURES = {
  '/api/v1/knowledge-bases/:id': 'kbIds',
  '/api/v1/knowledge-bases/:id/documents': 'kbIds',
  '/api/v1/knowledge-bases/:id/collections': 'kbIds',
  '/api/v1/chat/sessions/:id': 'sessionIds',
  '/api/v1/chat/sessions/:id/runs': 'sessionIds',
  '/api/v1/documents/:id': 'docIds',
  '/api/v1/documents/:id/chunks': 'docIds',
  '/api/v1/models/:id': 'modelIds',
  '/api/v1/models/:id/references': 'modelIds',
  '/api/v1/model-services/:id': 'serviceIds',
  '/api/v1/model-services/:id/references': 'serviceIds',
};

/** 登录态下取真实资源 id，用于动态段与写前置校验的断言（只读列表接口）。 */
let FIXTURES = null;
async function discoverFixtures() {
  if (FIXTURES) return FIXTURES;
  const pick = (text, keys) => {
    try {
      const body = JSON.parse(text);
      const list = Array.isArray(body) ? body : (body.items ?? body.data ?? []);
      return Array.isArray(list)
        ? list.flatMap((x) => keys.map((k) => x?.[k])).filter((v) => typeof v === 'string')
        : [];
    } catch {
      return [];
    }
  };
  const kb = await request('/api/v1/knowledge-bases');
  const sessions = await request('/api/v1/chat/sessions?page=1&page_size=5');
  const models = await request('/api/v1/models');
  const services = await request('/api/v1/model-services');
  const docs = await request('/api/v1/documents?page=1&page_size=5');
  const fixtures = {
    kbIds: pick(kb.text, ['id']),
    sessionIds: pick(sessions.text, ['id']),
    modelIds: pick(models.text, ['id']),
    serviceIds: pick(services.text, ['id']),
    docIds: pick(docs.text, ['id']),
  };
  console.log(
    `fixtures: kb=${fixtures.kbIds.length} session=${fixtures.sessionIds.length} model=${fixtures.modelIds.length} service=${fixtures.serviceIds.length} doc=${fixtures.docIds.length}`,
  );
  FIXTURES = fixtures;
  return fixtures;
}

async function sweepPages() {
  const routes = collectRoutes('src/app', 'page.tsx')
    .map((r) => r.route)
    .sort();
  for (const route of routes) {
    const id = `B4-PAGE ${route}`;
    if (isDynamic(route)) {
      // catch-all 无单一资源语义 → skip；其余按路由映射的真实 id 探一次
      const pageKey = route.includes('...') ? undefined : PAGE_DYNAMIC_FIXTURES[route];
      const pageIds = COOKIE && pageKey ? ((await discoverFixtures())[pageKey] ?? []) : [];
      if (pageIds.length > 0) {
        const real = route.replace(':id', pageIds[0]);
        const res = await request(real);
        const ok = res.status === 200 && /<html/i.test(res.text);
        rec(
          id,
          '动态段页面登录态应 200',
          ok ? 'pass' : 'fail',
          `${real} → HTTP ${res.status}，${res.ms}ms`,
        );
      } else {
        rec(
          id,
          '页面路由契约',
          'skip',
          route.includes('...')
            ? 'catch-all 页面无单一资源语义，不按单个 id 探测'
            : '动态段需真实资源 ID；该账户暂无此类资源，负向契约由 B3-KB-02 覆盖',
        );
      }
      continue;
    }
    const res = await request(route);
    if (res.status >= 500 || res.status === 0) {
      rec(id, '页面路由契约', 'fail', `HTTP ${res.status}，${res.ms}ms（5xx/不可达）`);
      continue;
    }
    const isPublic = PUBLIC_PAGES.has(route);
    if (!COOKIE) {
      if (isPublic) {
        const ok = res.status === 200 && /<html/i.test(res.text);
        rec(
          id,
          '公开页应 200 且返回 HTML',
          ok ? 'pass' : 'fail',
          `HTTP ${res.status}，${res.ms}ms`,
        );
      } else {
        const loc = res.headers.get('location') ?? '';
        const ok = [301, 302, 303, 307, 308].includes(res.status) && /\/login/.test(loc);
        rec(
          id,
          '受保护页未登录应跳登录',
          ok ? 'pass' : 'fail',
          `HTTP ${res.status} → ${loc || '(无 Location)'}，${res.ms}ms`,
        );
      }
    } else if (LOGIN_ENTRY_PAGES.has(route)) {
      // 已登录访问登录/注册入口应重定向离站登录页，不应再渲染表单；privacy/terms/forgot 登录后仍可访问
      const loc = res.headers.get('location') ?? '';
      const ok = [301, 302, 303, 307, 308].includes(res.status) && !/\/login/.test(loc);
      rec(
        id,
        '已登录访问登录入口应跳站内首页',
        ok ? 'pass' : 'fail',
        `HTTP ${res.status} → ${loc || '(无 Location)'}，${res.ms}ms`,
      );
    } else if (isPublic) {
      const ok = res.status === 200 && /<html/i.test(res.text);
      rec(id, '公开页登录后仍应 200', ok ? 'pass' : 'fail', `HTTP ${res.status}，${res.ms}ms`);
    } else {
      const ok =
        res.status === 200 && /<html/i.test(res.text) && !/Internal Server Error/i.test(res.text);
      rec(
        id,
        '受保护页登录后应 200',
        ok ? 'pass' : 'fail',
        `HTTP ${res.status}，${res.text.length}B，${res.ms}ms`,
      );
    }
  }
}

async function sweepApis() {
  const routes = collectRoutes('src/app/api', 'route.ts').sort((a, b) =>
    a.route.localeCompare(b.route),
  );
  for (const { route, methods } of routes) {
    const id = `B4-API ${route}`;
    if (isDynamic(route)) {
      const key = DYNAMIC_FIXTURES[route];
      const ids = COOKIE && key ? ((await discoverFixtures())[key] ?? []) : [];
      const hasGet = methods.includes('GET');
      if (hasGet && ids.length > 0) {
        const real = route.replace(':id', ids[0]);
        const res = await request(real);
        rec(
          id,
          '动态段登录态 200',
          res.status === 200 ? 'pass' : 'fail',
          `${real} → HTTP ${res.status}，${res.ms}ms`,
        );
      } else {
        rec(
          id,
          'API 契约',
          'skip',
          !hasGet
            ? `该路由只导出 ${methods.join('/') || '(未知)'}，属写入语义，只读扫描不探测`
            : '动态段需真实资源 ID；该账户暂无此类资源，负向契约由 B3-KB-02 / B3-DOC-01 覆盖',
        );
      }
      continue;
    }
    const isPublic = PUBLIC_APIS.has(route);
    // 登录态下只探只读端点：写入类端点会改生产数据，跑测试不能等于写测试
    if (COOKIE && !methods.includes('GET')) {
      rec(
        id,
        '写入类端点未探测',
        'skip',
        `仅导出 ${methods.join('/') || '(未知)'}，只读扫描不探测写入类端点`,
      );
      continue;
    }
    // 按路由真实导出的方法探测：有 GET 用 GET，否则用导出的第一个方法
    const probeMethod = methods.includes('GET') ? 'GET' : (methods[0] ?? 'GET');
    const res = await request(route, {
      method: probeMethod,
      ...(probeMethod === 'GET' ? {} : { body: '{}' }),
    });
    if (res.status === 0) {
      rec(id, 'API 可达性', 'fail', `不可达：${res.text.slice(0, 80)}`);
      continue;
    }
    if (res.status >= 500) {
      rec(id, 'API 不得 5xx', 'fail', `HTTP ${res.status}，${res.ms}ms`);
      continue;
    }
    if (isPublic) {
      rec(id, '公开 API 非 5xx', 'pass', `HTTP ${res.status}，${res.ms}ms`);
      continue;
    }
    if (!COOKIE) {
      // 方法探测后仍 405（例如只导出 PATCH 却按 POST 探到）：换用导出方法重探一次
      const other = methods.find((m) => m !== probeMethod);
      const probe =
        res.status === 405 && other ? await request(route, { method: other, body: '{}' }) : res;
      let hasErrorEnvelope = false;
      let code = '(非 JSON)';
      try {
        const body = JSON.parse(probe.text);
        hasErrorEnvelope = Boolean(
          body?.error?.code && body?.error?.message && body?.error?.request_id,
        );
        code = body?.error?.code ?? '(无)';
      } catch {
        hasErrorEnvelope = false;
      }
      const ok = probe.status === 401 && hasErrorEnvelope;
      rec(
        id,
        '受保护 API 未登录应 401 且带错误信封',
        ok ? 'pass' : 'fail',
        `HTTP ${probe.status}（方法 ${probeMethod}${other && probe !== res ? `→${other}` : ''}），error.code=${code}`,
      );
    } else {
      const ok = res.status < 500;
      rec(id, '登录态 GET 非 5xx', ok ? 'pass' : 'fail', `HTTP ${res.status}，${res.ms}ms`);
    }
  }
}

async function sweepSecurity() {
  const res = await request('/login');
  const h = res.headers;
  rec(
    'B3-SEC-01',
    '安全响应头齐全',
    (h.get('x-content-type-options') ?? '')
      .split(',')
      .map((v) => v.trim())
      .includes('nosniff') && Boolean(h.get('x-frame-options') ?? h.get('content-security-policy'))
      ? 'pass'
      : 'fail',
    `x-content-type-options=${h.get('x-content-type-options')}；x-frame-options=${h.get('x-frame-options')}；csp=${h.get('content-security-policy') ? '有' : '无'}`,
  );

  const health = await request('/api/v1/health');
  rec(
    'B3-SEC-02',
    '健康检查契约',
    health.status === 200 && /"status"\s*:\s*"ok"/.test(health.text) ? 'pass' : 'fail',
    `HTTP ${health.status}，${health.text.slice(0, 80)}，${health.ms}ms`,
  );

  const site = await request('/api/v1/site-config');
  let siteName = '';
  try {
    siteName = JSON.parse(site.text)?.site_name ?? '';
  } catch {
    siteName = '';
  }
  rec(
    'B3-SET-01',
    '站点配置可见且带站点名',
    site.status === 200 && siteName ? 'pass' : 'fail',
    `HTTP ${site.status}，site_name=${siteName}`,
  );

  const badLogin = await request('/api/v1/auth/login/password', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email: 'nobody@example.invalid', password: 'x'.repeat(12) }),
  });
  let code = '';
  try {
    code = JSON.parse(badLogin.text)?.error?.code ?? '';
  } catch {
    code = '';
  }
  rec(
    'B3-SEC-03',
    '错误口令返回明确错误码而非 5xx',
    badLogin.status >= 400 && badLogin.status < 500 && Boolean(code) ? 'pass' : 'fail',
    `HTTP ${badLogin.status}，code=${code || '(无)'}`,
  );

  const unauth = await request('/api/v1/knowledge-bases', { noCookie: true });
  rec(
    'B3-KB-01',
    '未登录访问知识库被拒',
    unauth.status === 401 ? 'pass' : 'fail',
    `HTTP ${unauth.status}，${unauth.ms}ms`,
  );

  const randomId = '00000000-0000-0000-0000-000000000000';
  const notFound = await request(`/api/v1/knowledge-bases/${randomId}`);
  rec(
    'B3-KB-02',
    '不存在的资源不泄露内容（404/401）',
    [401, 404].includes(notFound.status) ? 'pass' : 'fail',
    `HTTP ${notFound.status}`,
  );

  // CHAT 空问题校验：用真实会话 id 发空问题，期望 400 + VALIDATION_FAILED + field=question。
  // 校验发生在建 run 之前，故不产生任何写入。
  if (!COOKIE) {
    rec('B3-CHAT-01', '空问题 CHAT 校验', 'skip', '无登录 Cookie，SSE 端点无法建立会话');
  } else {
    const { sessionIds } = await discoverFixtures();
    if (sessionIds.length === 0) {
      rec('B3-CHAT-01', '空问题 CHAT 校验', 'skip', '该账户暂无会话，缺真实 session id');
    } else {
      const empty = await request(`/api/v1/chat/sessions/${sessionIds[0]}/runs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: BASE },
        body: JSON.stringify({ question: '' }),
      });
      let emptyCode = '';
      let emptyField = '';
      try {
        const body = JSON.parse(empty.text);
        emptyCode = body?.error?.code ?? '';
        emptyField = body?.error?.details?.issues?.[0]?.field ?? '';
      } catch {
        emptyCode = '';
      }
      const ok =
        empty.status === 400 && emptyCode === 'VALIDATION_FAILED' && emptyField === 'question';
      rec(
        'B3-CHAT-01',
        '空问题 CHAT 校验',
        ok ? 'pass' : 'fail',
        `HTTP ${empty.status}，code=${emptyCode || '(无)'}，field=${emptyField || '(无)'}，${empty.ms}ms`,
      );
    }
  }

  // 文档列表契约：账户内无知识库时用"不存在的库"做负向断言（不得返回空列表冒充成功）。
  const docProbe = await request(
    '/api/v1/knowledge-bases/00000000-0000-0000-0000-000000000000/documents',
  );
  let docCode = '';
  try {
    docCode = JSON.parse(docProbe.text)?.error?.code ?? '';
  } catch {
    docCode = '';
  }
  rec(
    'B3-DOC-01',
    '文档列表对不存在的库返回明确 404',
    COOKIE
      ? docProbe.status === 404
        ? 'pass'
        : 'fail'
      : [401, 404].includes(docProbe.status)
        ? 'pass'
        : 'fail',
    `HTTP ${docProbe.status}，code=${docCode || '(无)'}`,
  );
  rec(
    'B3-SEC-04',
    'SSRF 内网地址导入拦截',
    'skip',
    '该断言会创建导入任务，只在本地/测试环境跑，生产不执行写入',
  );
}

async function main() {
  console.log(`BASE=${BASE} cookie=${COOKIE ? '有' : '无'} → ${OUT_DIR}`);
  await sweepPages();
  await sweepApis();
  await sweepSecurity();

  const summary = {
    base: BASE,
    generatedAt: new Date().toISOString(),
    withCookie: Boolean(COOKIE),
    counts: results.reduce((acc, r) => ({ ...acc, [r.status]: (acc[r.status] ?? 0) + 1 }), {}),
    results,
  };
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(`${OUT_DIR}/contract_sweep.json`, `${JSON.stringify(summary, null, 2)}\n`);

  const lines = [
    `# API 契约与全路由扫描（batch3/batch4）`,
    '',
    `- 目标：${BASE}`,
    `- 时间：${summary.generatedAt}`,
    `- 登录 Cookie：${COOKIE ? '已提供' : '未提供（仅未登录断言）'}`,
    `- 统计：${Object.entries(summary.counts)
      .map(([k, v]) => `${k} ${v}`)
      .join(' / ')}`,
    '',
    '| 用例 | 断言 | 结果 | 证据 |',
    '| --- | --- | --- | --- |',
    ...results.map(
      (r) => `| ${r.id} | ${r.title} | ${r.status} | ${r.evidence.replace(/\|/g, '/')} |`,
    ),
    '',
  ];
  writeFileSync(`${OUT_DIR}/contract_sweep.md`, lines.join('\n'));
  console.log(`\n输出：${OUT_DIR}/contract_sweep.{json,md}`);
  if ((summary.counts.fail ?? 0) > 0) process.exitCode = 1;
}

main();
