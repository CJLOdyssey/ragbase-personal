/**
 * 实现指纹（视觉基线绑定对象）。
 *
 * 口径见 docs/engineering/visual_testing_strategy.md §9：
 * 基线绑定的不再是原型 HTML，而是「当前实现」——src 内容哈希 + package-lock +
 * 构建产物（路由清单）+ 影响渲染的配置与设计令牌。
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** 递归收集目录下的全部普通文件（排序后返回相对路径）。 */
function walkFiles(root, dir) {
  const absolute = join(root, dir);
  if (!existsSync(absolute)) {
    return [];
  }
  const files = [];
  const stack = [absolute];
  while (stack.length > 0) {
    const current = stack.pop();
    const entries = readdirSync(current, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    for (const entry of entries) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        files.push(relative(root, full).split('\\').join('/'));
      }
    }
  }
  return files.sort();
}

function hashFileList(root, files) {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file);
    hash.update('\0');
    hash.update(readFileSync(join(root, file)));
    hash.update('\0');
  }
  return hash.toString('hex');
}

const CONFIG_FILES = [
  'next.config.ts',
  'tsconfig.json',
  'postcss.config.mjs',
  'docs/ui/design_tokens.json',
  'tests/fixtures/ui/screens.json',
  'scripts/visual_states.mjs',
];

const BUILD_ARTIFACTS = ['.next/app-path-routes-manifest.json', '.next/routes-manifest.json'];

/**
 * 计算实现指纹。
 * @param {string} [root]
 * @returns {{algorithm: string, sourceHash: string, lockfileHash: string, configHash: string, buildHash: string, buildId: string | null, fingerprint: string, fileCount: number}}
 */
export function computeImplementationFingerprint(root = process.cwd()) {
  const srcFiles = walkFiles(root, 'src');
  const sourceHash = hashFileList(root, srcFiles);
  const lockfileHash = sha256(readFileSync(resolve(root, 'package-lock.json')));

  const presentConfigFiles = CONFIG_FILES.filter((file) => existsSync(resolve(root, file)));
  const configHash = hashFileList(root, presentConfigFiles);

  const presentBuildArtifacts = BUILD_ARTIFACTS.filter((file) => existsSync(resolve(root, file)));
  const buildHash = hashFileList(root, presentBuildArtifacts);
  let buildId = null;
  if (existsSync(resolve(root, '.next/BUILD_ID'))) {
    buildId = readFileSync(resolve(root, '.next/BUILD_ID'), 'utf8').trim();
  }

  const fingerprint = sha256(
    JSON.stringify({
      schemaVersion: 2,
      sourceHash,
      lockfileHash,
      configHash,
      buildHash,
    }),
  );

  return {
    algorithm: 'sha256',
    sourceHash,
    lockfileHash,
    configHash,
    buildHash,
    buildId,
    fingerprint,
    fileCount: srcFiles.length,
    includes: {
      source: `src/** (${srcFiles.length} files)`,
      lockfile: 'package-lock.json',
      config: presentConfigFiles,
      buildArtifacts: presentBuildArtifacts,
    },
  };
}

/** 统计目录（或文件）的修改时间，仅用于日志辅助，不参与指纹。 */
export function latestMtime(root, dir) {
  const absolute = resolve(root, dir);
  if (!existsSync(absolute)) {
    return null;
  }
  const stats = statSync(absolute);
  return stats.mtime.toISOString();
}
