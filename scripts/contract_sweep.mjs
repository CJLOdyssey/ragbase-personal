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
const COOKIE = process.env.COOKIE ?? (COOKIE_FILE ? readFileSync(COOKIE_FILE, 'utf8').trim() : '');
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 20000);
const STAMP = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const OUT_DIR = `output/test_execution_${STAMP}`;

/** (auth) 路由组内的页面为公开页；其余页面默认受保护。 */
const PUBLIC_PAGES = new Set(['/login', '/register', '/forgot', '/privacy', '/terms']);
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
  try {
    const res = await fetch(`${BASE}${path}`, {
      redirect: 'manual',
      signal: controller.signal,
      ...init,
      headers: { ...(init.headers ?? {}), ...(COOKIE ? { cookie: COOKIE } : {}) },
    });
    const text = await res.text();
    return { status: res.status, headers: res.headers, text, ms: Date.now() - started };
  } catch (error) {
    return { status: 0, headers: new Headers(), text: String(error), ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

const isDynamic = (route) => route.includes(':id');

async function sweepPages() {
  const routes = collectRoutes('src/app', 'page.tsx')
    .map((r) => r.route)
    .sort();
  for (const route of routes) {
    const id = `B4-PAGE ${route}`;
    if (isDynamic(route)) {
      rec(id, '页面路由契约', 'skip', '动态段缺少真实 ID，需登录后按真实资源复测');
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
      rec(id, 'API 契约', 'skip', '动态段缺少真实 ID');
      continue;
    }
    const isPublic = PUBLIC_APIS.has(route);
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

  const unauth = await request('/api/v1/knowledge-bases');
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

  rec(
    'B3-CHAT-01',
    '空问题 CHAT 校验',
    'skip',
    'SSE 端点需登录 Cookie；生产未持有效会话，未伪造通过（需测试账号口令或本地环境）',
  );
  rec('B3-DOC-01', '文档列表契约', 'skip', '需登录 Cookie 与真实知识库 ID');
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
