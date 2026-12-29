import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 文档结构守卫。
 *
 * 目的：把 ADR-0055～0060 定下的目录约定从「靠人记」变成「改坏会红」。
 * 十条断言语义：
 * 1. `docs/README.md` 的登记表与磁盘文件双向一致；
 * 2. 全仓出现的 `docs/…md|json|yaml|html` 路径必须真实存在；
 * 3. 跨文件 `文件.md#锚点` 必须命中目标文件的真实标题；
 * 4. 每份正文都有速读卡、卷标题；合订本有 `<!-- source:` 卷来源注释；
 * 5. `decisions.md` 的 ADR 目录与正文 ADR 标题集合完全一致；
 * 6. 正文禁止出现版本号行、修订记录、变更记录（ADR-0059/0060）；
 * 7. 单文件体量不超过阈值，超了必须按复审条件拆分；
 * 8. 根 `README.md` 的目录树必须覆盖实际存在的一级目录（ADR-0062）；
 * 9. `docs/prototype/README.md` 声明的份数 = 表格行数 = 磁盘 html 数（ADR-0062）；
 * 10. 正文单行宽度不超过阈值，代码块与表格行豁免（ADR-0062）。
 *
 * 唯一豁免：`docs/archive/` 是冻结留档，允许提到已删除的历史文件与旧路径。
 * 体量阈值改动必须同步对应 ADR 的复审条件，只许按拆分结果上调。
 */

const ROOT = process.cwd();
const SKIP_DIRS = new Set(['node_modules', '.next', 'tmp', 'output', '.git', 'coverage', 'dist']);

/** 8 份正式规范正文（相对仓库根）。 */
const BODY_FILES = [
  'docs/product/product.md',
  'docs/platform/architecture.md',
  'docs/api/api.md',
  'docs/data/data.md',
  'docs/engineering/engineering.md',
  'docs/platform/delivery.md',
  'docs/ui/ui.md',
  'docs/engineering/decisions.md',
];

/** 合订本（含 `<!-- source: -->` 卷来源注释）。 */
const COMPILED = [
  'docs/product/product.md',
  'docs/platform/architecture.md',
  'docs/data/data.md',
  'docs/engineering/engineering.md',
  'docs/platform/delivery.md',
];

/** 单文件行数上限（依据各 ADR 复审条件）。 */
const LINE_LIMITS: Record<string, number> = {
  'docs/archive/history.md': 4000,
  'docs/status/gaps_and_plans.md': 2000,
  'docs/status/development_task_queue.md': 1200,
  'docs/releases/release_log.md': 800,
  'docs/engineering/decisions.md': 1400,
};
const DEFAULT_BODY_LIMIT = 1300;

/** 单行宽度上限（字符）：超过即不可读，且会让 diff 无法审阅（ADR-0062）。 */
const LINE_WIDTH_LIMIT = 800;

/** 干净 checkout（CI）下不存在的本地产物目录：允许登记，但本地未生成时不算失效。 */
const LOCAL_ARTIFACT_DIRS = new Set(['tmp', 'output', 'ui-design-runs']);

/** 目录树比对时豁免的本地产物/依赖目录（gitignored，不属于仓库结构）。 */
const IGNORED_TOP_DIRS = new Set([
  'node_modules',
  '.next',
  '.git',
  'coverage',
  'dist',
  '.tmp-tool-results',
  '.idea',
  '.vscode',
]);

const docPathRe = /docs\/[A-Za-z0-9_./-]+\.(?:md|json|yaml|html)/g;
const linkRe = /\]\((?:\.\.\/|\.\/)?([A-Za-z0-9_./-]+\.md)#([^)]+)\)/g;

function walk(dir: string, exts: RegExp, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path, exts, out);
    else if (exts.test(entry.name)) out.push(path);
  }
  return out;
}

function read(path: string): string {
  return readFileSync(join(ROOT, path), 'utf8');
}

function lines(path: string): number {
  return read(path).split('\n').length;
}

function normHeading(text: string): string {
  return text.replace(/[^\w\u4e00-\u9fff]+/g, '').toLowerCase();
}

/** 目标文件的标题集合（1～6 级）。 */
function headings(path: string): Set<string> {
  const set = new Set<string>();
  for (const line of read(path).split('\n')) {
    const m = /^#{1,6}\s+(.+)$/.exec(line);
    if (m?.[1]) set.add(normHeading(m[1]));
  }
  return set;
}

/** 检查 2/3 的扫描范围：全仓源码与全部文档，但冻结留档自身跳过。 */
const SCAN_FILES = [
  ...walk(join(ROOT, 'docs'), /\.md$/).map((p) => p.replace(`${ROOT}/`, '')),
  ...walk(join(ROOT, 'scripts'), /\.(mjs|ts)$/).map((p) => p.replace(`${ROOT}/`, '')),
  ...walk(join(ROOT, 'tests'), /\.ts$/).map((p) => p.replace(`${ROOT}/`, '')),
  ...walk(join(ROOT, 'src'), /\.(ts|tsx)$/).map((p) => p.replace(`${ROOT}/`, '')),
  ...walk(join(ROOT, '.github'), /\.ya?ml$/).map((p) => p.replace(`${ROOT}/`, '')),
  'README.md',
  'AGENTS.md',
].filter((p) => !p.startsWith('docs/archive/'));

describe('文档结构单一来源', () => {
  it('docs/README.md 的登记与磁盘文件双向一致', () => {
    const readme = read('docs/README.md');
    const disk = walk(join(ROOT, 'docs'), /\.md$/)
      .map((p) => p.replace(`${ROOT}/docs/`, ''))
      .filter((p) => p !== 'README.md');

    const unlisted = disk.filter((p) => !readme.includes(p));
    expect(unlisted, `以下文档未在 docs/README.md 登记：\n${unlisted.join('\n')}`).toEqual([]);

    const mentioned = [...readme.matchAll(/`([A-Za-z0-9_/-]+\.md)`/g)]
      .map((m) => m[1])
      .filter((v): v is string => !!v);
    const missing = mentioned.filter(
      (p) => !existsSync(join(ROOT, 'docs', p)) && !existsSync(join(ROOT, p)),
    );
    expect(missing, `docs/README.md 登记了不存在的文档：\n${missing.join('\n')}`).toEqual([]);
  });

  it('全仓引用的 docs 路径必须存在', () => {
    const broken: string[] = [];
    for (const file of SCAN_FILES) {
      const text = read(file);
      for (const m of text.matchAll(docPathRe)) {
        if (!existsSync(join(ROOT, m[0]))) broken.push(`${file} → ${m[0]}`);
      }
    }
    expect(broken, `失效的文档路径：\n${broken.slice(0, 15).join('\n')}`).toEqual([]);
  });

  it('跨文件锚点必须命中目标标题', () => {
    const broken: string[] = [];
    for (const file of SCAN_FILES) {
      for (const m of read(file).matchAll(linkRe)) {
        const [, relPath, anchor] = m;
        if (!relPath || !anchor) continue;
        const target = join(file, '..', relPath).replace(/\/\.\//g, '/');
        if (!existsSync(join(ROOT, target))) continue; // 路径不存在由上一条断言负责
        if (!headings(target).has(normHeading(anchor)))
          broken.push(`${file} → ${relPath}#${anchor}`);
      }
    }
    expect(broken, `失效锚点：\n${broken.slice(0, 15).join('\n')}`).toEqual([]);
  });

  it('每份正文都有速读卡与卷结构，合订本有卷来源注释', () => {
    const problems: string[] = [];
    for (const file of BODY_FILES) {
      const head = read(file).split('\n').slice(0, 25).join('\n');
      if (!head.includes('> **一句话**')) problems.push(`${file} 缺速读卡（> **一句话**）`);
      if (!/^##\s+\S/m.test(read(file))) problems.push(`${file} 缺卷标题（## N. 卷名）`);
    }
    for (const file of COMPILED) {
      if (!read(file).includes('<!-- source:'))
        problems.push(`${file} 合订本缺 <!-- source: --> 卷来源注释`);
    }
    expect(problems, `正文结构不完整：\n${problems.join('\n')}`).toEqual([]);
  });

  it('ADR 目录与 ADR 标题集合一致', () => {
    const text = read('docs/engineering/decisions.md');
    const dir = new Set(
      [...text.matchAll(/^\|\s*(ADR-\d{4})\s*\|/gm)]
        .map((m) => m[1])
        .filter((v): v is string => !!v),
    );
    const heads = new Set(
      [...text.matchAll(/^#{2,3}\s+(ADR-\d{4})[：\s]/gm)]
        .map((m) => m[1])
        .filter((v): v is string => !!v),
    );
    const missing = [...heads].filter((n) => !dir.has(n));
    const extra = [...dir].filter((n) => !heads.has(n));
    expect(
      { missingFromDirectory: missing, directoryWithoutEntry: extra },
      'ADR 目录与正文条目不一致：新增 ADR 后必须重建目录',
    ).toEqual({ missingFromDirectory: [], directoryWithoutEntry: [] });
  });

  it('正文不维护版本号与修订记录（ADR-0059/0060）', () => {
    const banned = [/^- 版本：/m, /^## 修订记录/m, /^### 变更记录/m, /^## 变更记录/m];
    const hits: string[] = [];
    for (const file of [...BODY_FILES, 'docs/README.md', 'AGENTS.md', 'README.md']) {
      for (const re of banned) {
        if (re.test(read(file))) hits.push(`${file} 命中 ${re}`);
      }
    }
    expect(hits, `正文出现版本控制痕迹：\n${hits.join('\n')}`).toEqual([]);
  });

  it('文件体量不超过阈值', () => {
    const over: string[] = [];
    for (const file of BODY_FILES) {
      const limit = LINE_LIMITS[file] ?? DEFAULT_BODY_LIMIT;
      const n = lines(file);
      if (n > limit) over.push(`${file} ${n} 行 > 上限 ${limit}`);
    }
    for (const [file, limit] of Object.entries(LINE_LIMITS)) {
      const n = lines(file);
      if (n > limit) over.push(`${file} ${n} 行 > 上限 ${limit}`);
    }
    expect(over, `文件超长，请按 ADR 复审条件拆分：\n${over.join('\n')}`).toEqual([]);
  });

  it('根 README 目录树覆盖实际一级目录', () => {
    const text = read('README.md');
    const treeStart = text.indexOf('## 目录结构');
    const blockOpen = text.indexOf('```text', treeStart);
    const blockClose = text.indexOf('```', blockOpen + 7);
    expect(blockOpen, 'README.md 缺「## 目录结构」代码块').toBeGreaterThan(-1);
    const block = text.slice(blockOpen + 7, blockClose);

    const registered = new Set<string>();
    for (const line of block.split('\n')) {
      const m = /^[├└]──\s+([A-Za-z0-9._-]+)\//.exec(line);
      if (m?.[1]) registered.add(m[1]);
    }

    const actual = readdirSync(ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !IGNORED_TOP_DIRS.has(entry.name))
      .map((entry) => entry.name);
    const missing = actual.filter((dir) => !registered.has(dir));
    expect(
      missing,
      `实际存在但未登记进 README 目录树的一级目录（新增目录必须登记用途）：\n${missing.join('\n')}`,
    ).toEqual([]);

    const stale = [...registered].filter(
      (dir) =>
        !LOCAL_ARTIFACT_DIRS.has(dir) &&
        !existsSync(join(ROOT, dir)) &&
        !existsSync(join(ROOT, `${dir}/`)),
    );
    expect(stale, `README 目录树登记了不存在的目录：\n${stale.join('\n')}`).toEqual([]);
  });

  it('原型索引声明的份数与表格行数、磁盘文件数一致', () => {
    const text = read('docs/prototype/README.md');
    const stated = /上表\s*(\d+)\s*份/.exec(text)?.[1];
    expect(stated, 'docs/prototype/README.md 缺「上表 N 份」的份数声明').toBeTruthy();

    const listedAll = [...text.matchAll(/^\|[^|\n]*\|\s*`([^`\n]+\.html)`\s*\|/gm)]
      .map((m) => m[1])
      .filter((v): v is string => !!v);
    const diskAll = walk(join(ROOT, 'docs/prototype'), /\.html$/)
      .map((p) => p.replace(`${ROOT}/docs/prototype/`, ''))
      .sort();

    // `slices/` 是单模块只读导出物，不算基准原型：只校验它被登记在「导出切片」一节，不参与份数声明
    const isSlice = (p: string) => p.startsWith('slices/');
    const listed = listedAll.filter((p) => !isSlice(p));
    const disk = diskAll.filter((p) => !isSlice(p));
    const listedSlices = listedAll.filter(isSlice).sort();
    const diskSlices = diskAll.filter(isSlice);

    const missingOnDisk = listedAll.filter((p) => !existsSync(join(ROOT, 'docs/prototype', p)));
    expect(missingOnDisk, `原型索引登记了不存在的文件：\n${missingOnDisk.join('\n')}`).toEqual([]);

    const unlisted = disk.filter((p) => !listed.includes(p));
    expect(
      unlisted,
      `docs/prototype/ 下存在未登记的原型（每模块只留一份基准，删稿或补登记）：\n${unlisted.join('\n')}`,
    ).toEqual([]);

    expect(
      { stated: Number(stated), listed: listed.length, disk: disk.length },
      '原型索引的份数声明、表格行数、磁盘文件数必须三者相等',
    ).toEqual({ stated: listed.length, listed: listed.length, disk: listed.length });

    expect(
      listedSlices,
      `导出切片未登记（slices/ 下每个文件都要在「导出切片」一节列出）：\n${diskSlices.join('\n')}`,
    ).toEqual(diskSlices);
    const sliceSection = text.slice(text.indexOf('## 导出切片'));
    if (diskSlices.length) {
      expect(sliceSection, 'docs/prototype/README.md 缺「## 导出切片」小节').toContain('导出切片');
      for (const slice of diskSlices) {
        expect(sliceSection, `「导出切片」一节未说明 ${slice} 的定位或再生成命令`).toContain(slice);
      }
    }
  });

  it('正文单行宽度不超过阈值（代码块与表格行豁免）', () => {
    const targets = [
      ...BODY_FILES,
      ...walk(join(ROOT, 'docs'), /\.md$/).map((p) => p.replace(`${ROOT}/`, '')),
      'README.md',
      'AGENTS.md',
    ].filter((p, i, all) => !p.startsWith('docs/archive/') && all.indexOf(p) === i);

    const wide: string[] = [];
    for (const file of targets) {
      let inBlock = false;
      read(file)
        .split('\n')
        .forEach((line, i) => {
          if (line.trimStart().startsWith('```')) {
            inBlock = !inBlock;
            return;
          }
          if (inBlock || line.trimStart().startsWith('|')) return;
          if (line.length > LINE_WIDTH_LIMIT)
            wide.push(`${file}:${i + 1} ${line.length} 字符 > ${LINE_WIDTH_LIMIT}`);
        });
    }
    expect(wide, `超宽行，请在标点处换行或拆成列表：\n${wide.join('\n')}`).toEqual([]);
  });
});
