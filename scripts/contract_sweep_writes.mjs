/**
 * 写入类契约扫描：在自有账户内建带唯一前缀的隔离资源，逐条实测写入端点，结束后一律软删 + 彻底清除。
 * 与只读扫描（scripts/contract_sweep.mjs）互补：那边坚持「不写生产」，这里只负责必须写才能验的端点，
 * 因此每次运行都以 `probe-<时间戳>` 前缀创建，并在 finally 中回收，最后核验零残留。
 *
 * 用法：BASE=https://ragbase.odopen.top COOKIE_FILE=tmp/prod_cookie.txt node scripts/contract_sweep_writes.mjs
 * 输出：output/test_execution_20261227/contract_sweep_writes.{json,md}（output/ 已被 gitignore，作证据保留）
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'https://ragbase.odopen.top';
const COOKIE = readFileSync(process.env.COOKIE_FILE, 'utf8').trim();
const OUT_DIR = process.env.OUT_DIR ?? 'output/test_execution_20261227';
const TAG = `probe-${Date.now()}`;
const records = [];
const created = { kbId: null, docId: null, collectionId: null, memoryId: null, sessionId: null };

function rec(id, action, status, detail) {
  records.push({ id, action, status, detail });
  console.log(`${status.toUpperCase().padEnd(5)} ${id} ${action} — ${detail}`);
}

async function api(path, { method = 'GET', body } = {}) {
  const started = performance.now();
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      cookie: COOKIE,
      origin: BASE,
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, text, ms: Math.round(performance.now() - started) };
}

function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function cleanup() {
  // 顺序：文档 → 知识库 → 文件夹 → 记忆 → 会话；失败也继续，最后统一核验
  if (created.kbId) {
    await api(`/api/v1/knowledge-bases/${created.kbId}`, { method: 'DELETE' });
    await api('/api/v1/trash/purge', {
      method: 'POST',
      body: { resource_type: 'knowledge_base', id: created.kbId },
    });
  }
  if (created.collectionId) {
    await api(`/api/v1/collections/${created.collectionId}`, { method: 'DELETE' });
  }
  // 记忆与会话的 DELETE 都是软删，必须再走回收站彻底清除，否则会留在库里
  if (created.memoryId) {
    await api(`/api/v1/memories/${created.memoryId}`, { method: 'DELETE' });
    await api('/api/v1/trash/purge', {
      method: 'POST',
      body: { resource_type: 'memory', id: created.memoryId },
    });
  }
  if (created.sessionId) {
    await api(`/api/v1/chat/sessions/${created.sessionId}`, { method: 'DELETE' });
    await api('/api/v1/trash/purge', {
      method: 'POST',
      body: { resource_type: 'chat_session', id: created.sessionId },
    });
  }
}

try {
  // 1. 知识库创建 / 改名
  const kb = await api('/api/v1/knowledge-bases', {
    method: 'POST',
    body: { name: `${TAG} 写入探针` },
  });
  const kbBody = json(kb.text);
  created.kbId = kbBody?.id ?? null;
  rec(
    'W-KB-01',
    'POST 创建知识库',
    kb.status === 201 && created.kbId ? 'pass' : 'fail',
    `HTTP ${kb.status}，${kb.ms}ms`,
  );

  if (created.kbId) {
    const patch = await api(`/api/v1/knowledge-bases/${created.kbId}`, {
      method: 'PATCH',
      body: { name: `${TAG} 改名后` },
    });
    rec(
      'W-KB-02',
      'PATCH 知识库改名',
      patch.status === 200 ? 'pass' : 'fail',
      `HTTP ${patch.status}，${patch.ms}ms`,
    );

    const doc = await api(`/api/v1/knowledge-bases/${created.kbId}/documents/custom-text`, {
      method: 'POST',
      body: { name: `${TAG} 文档`, text: '写入探针用的临时正文，仅用于验证契约，验证后立即删除。' },
    });
    const docBody = json(doc.text);
    created.docId = docBody?.document_id ?? docBody?.document?.id ?? null;
    rec(
      'W-DOC-01',
      'POST 自建文档入队',
      doc.status === 202 ? 'pass' : 'fail',
      `HTTP ${doc.status}，${doc.ms}ms`,
    );

    const search = await api(`/api/v1/knowledge-bases/${created.kbId}/search`, {
      method: 'POST',
      body: { query: '写入探针', top_k: 3 },
    });
    rec(
      'W-KB-03',
      'POST 检索（写检索日志）',
      search.status === 200 ? 'pass' : 'fail',
      `HTTP ${search.status}，${search.ms}ms`,
    );
  }

  // 2. 文件夹创建 / 改名 / 删除
  const col = await api(
    created.kbId
      ? `/api/v1/knowledge-bases/${created.kbId}/collections`
      : '/api/v1/knowledge-bases',
    { method: 'POST', body: { name: `${TAG} 文件夹` } },
  );
  const colBody = json(col.text);
  created.collectionId = colBody?.id ?? null;
  rec(
    'W-COL-01',
    'POST 创建文件夹',
    col.status === 201 && created.collectionId ? 'pass' : 'fail',
    `HTTP ${col.status}，${col.ms}ms`,
  );
  if (created.collectionId) {
    const colPatch = await api(`/api/v1/collections/${created.collectionId}`, {
      method: 'PATCH',
      body: { name: `${TAG} 文件夹改名` },
    });
    rec(
      'W-COL-02',
      'PATCH 文件夹改名',
      colPatch.status === 200 ? 'pass' : 'fail',
      `HTTP ${colPatch.status}，${colPatch.ms}ms`,
    );
  }

  // 3. 记忆创建 / 改开关 / 删除
  const mem = await api('/api/v1/memories', {
    method: 'POST',
    body: { content: `${TAG} 临时记忆` },
  });
  const memBody = json(mem.text);
  created.memoryId = memBody?.id ?? null;
  rec(
    'W-MEM-01',
    'POST 创建记忆',
    mem.status === 201 && created.memoryId ? 'pass' : 'fail',
    `HTTP ${mem.status}，${mem.ms}ms`,
  );
  if (created.memoryId) {
    const memPatch = await api(`/api/v1/memories/${created.memoryId}`, {
      method: 'PATCH',
      body: { enabled: false },
    });
    rec(
      'W-MEM-02',
      'PATCH 记忆开关',
      memPatch.status === 200 ? 'pass' : 'fail',
      `HTTP ${memPatch.status}，${memPatch.ms}ms`,
    );
    const memDel = await api(`/api/v1/memories/${created.memoryId}`, { method: 'DELETE' });
    rec(
      'W-MEM-03',
      'DELETE 记忆',
      memDel.status === 204 || memDel.status === 200 ? 'pass' : 'fail',
      `HTTP ${memDel.status}，${memDel.ms}ms`,
    );
  }

  // 4. 会话创建 / 软删 / 回收站恢复 / 彻底删除
  const sess = await api('/api/v1/chat/sessions', {
    method: 'POST',
    body: { title: `${TAG} 会话` },
  });
  const sessBody = json(sess.text);
  created.sessionId = sessBody?.id ?? null;
  rec(
    'W-SES-01',
    'POST 创建会话',
    sess.status === 201 && created.sessionId ? 'pass' : 'fail',
    `HTTP ${sess.status}，${sess.ms}ms`,
  );
  if (created.sessionId) {
    const del = await api(`/api/v1/chat/sessions/${created.sessionId}`, { method: 'DELETE' });
    rec(
      'W-SES-02',
      'DELETE 会话（软删）',
      del.status === 204 || del.status === 200 ? 'pass' : 'fail',
      `HTTP ${del.status}，${del.ms}ms`,
    );
    const restore = await api('/api/v1/trash/restore', {
      method: 'POST',
      body: { resource_type: 'chat_session', id: created.sessionId },
    });
    rec(
      'W-TR-01',
      'POST 回收站恢复会话',
      restore.status === 200 || restore.status === 204 ? 'pass' : 'fail',
      `HTTP ${restore.status}，${restore.ms}ms`,
    );
  }

  // 5. 知识库软删 → 回收站恢复 → 彻底删除（清理主路径）
  if (created.kbId) {
    const kbDel = await api(`/api/v1/knowledge-bases/${created.kbId}`, { method: 'DELETE' });
    rec(
      'W-KB-04',
      'DELETE 知识库（软删）',
      kbDel.status === 204 || kbDel.status === 200 ? 'pass' : 'fail',
      `HTTP ${kbDel.status}，${kbDel.ms}ms`,
    );
    const kbRestore = await api('/api/v1/trash/restore', {
      method: 'POST',
      body: { resource_type: 'knowledge_base', id: created.kbId },
    });
    rec(
      'W-TR-02',
      'POST 回收站恢复知识库',
      kbRestore.status === 200 || kbRestore.status === 204 ? 'pass' : 'fail',
      `HTTP ${kbRestore.status}，${kbRestore.ms}ms`,
    );
  }
} catch (error) {
  rec('W-FATAL', '探针异常', 'fail', String(error).slice(0, 200));
} finally {
  await cleanup();
  // 清理后核验：活库与回收站都不能留带本次前缀的数据
  const kbList = await api('/api/v1/knowledge-bases');
  const memList = await api('/api/v1/memories?page=1&page_size=100');
  const trash = await api('/api/v1/trash');
  const leftoverKb = (json(kbList.text)?.items ?? []).some((x) =>
    String(x.name ?? '').startsWith(TAG),
  );
  const leftoverMem = (json(memList.text)?.items ?? []).some((x) =>
    String(x.content ?? '').startsWith(TAG),
  );
  // purge 是异步受理（202），回收站里可能还有正在清理的条目，必须单独查
  const leftoverTrash = trash.text.includes(TAG);
  rec(
    'W-CLEAN',
    '探针数据清理核验',
    leftoverKb || leftoverMem || leftoverTrash ? 'fail' : 'pass',
    `活库知识库=${leftoverKb} 活库记忆=${leftoverMem} 回收站残留=${leftoverTrash}`,
  );
}

mkdirSync(OUT_DIR, { recursive: true });
const pass = records.filter((r) => r.status === 'pass').length;
const fail = records.filter((r) => r.status === 'fail').length;
writeFileSync(
  `${OUT_DIR}/contract_sweep_writes.json`,
  `${JSON.stringify({ tag: TAG, base: BASE, pass, fail, total: records.length, records }, null, 2)}\n`,
);
const lines = [
  `# 写入类契约探针（${TAG}）`,
  '',
  `- 目标：${BASE}`,
  `- 结果：pass ${pass} / fail ${fail} / 共 ${records.length}`,
  '',
  '| 编号 | 动作 | 结果 | 明细 |',
  '|---|---|---|---|',
  ...records.map((r) => `| ${r.id} | ${r.action} | ${r.status} | ${r.detail} |`),
  '',
];
writeFileSync(`${OUT_DIR}/contract_sweep_writes.md`, lines.join('\n'));
console.log(`\npass=${pass} fail=${fail} total=${records.length}`);
