import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface PackageJsonShape {
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

interface RawLicenseEntry {
  licenses?: string | string[] | { type?: string };
  path?: string;
}

interface LicenseEntry {
  name: string;
  version: string;
  license: string;
  relationship: 'direct' | 'transitive';
  path: string;
  isProjectPackage: boolean;
  allowed: boolean;
  review: 'standard' | 'reviewed_exception' | 'dual_license' | 'project_package' | 'rejected';
}

const STANDARD_LICENSES = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'BlueOak-1.0.0',
  'PSF-2.0',
  'MIT-0',
  'Zlib',
  'CC0-1.0',
  'CC-BY-3.0',
  'CC-BY-4.0',
]);

const REVIEWED_EXCEPTIONS = new Set(['MPL-2.0', 'LGPL-3.0-or-later']);

const TOKEN_ALIASES: Record<string, string> = {
  Apache2: 'Apache-2.0',
  BSD: 'BSD-2-Clause',
};

const REVIEW_NOTES: Record<string, string> = {
  'MPL-2.0': 'Reviewed: unmodified build/test tooling (lightningcss, axe-core)',
  'LGPL-3.0-or-later':
    'Reviewed: unmodified optional native image library (sharp/libvips); retain notices and source offer',
};

function normalizeToken(token: string): string {
  const stripped = token.replace(/\*$/, '').trim();
  return TOKEN_ALIASES[stripped] ?? stripped;
}

function splitTopLevel(expression: string, operator: ' OR ' | ' AND '): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < expression.length; index += 1) {
    const char = expression[index];
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    } else if (depth === 0 && expression.startsWith(operator, index)) {
      parts.push(expression.slice(start, index));
      start = index + operator.length;
      index += operator.length - 1;
    }
  }
  if (parts.length === 0) {
    return [expression];
  }
  parts.push(expression.slice(start));
  return parts;
}

function stripOuterParentheses(expression: string): string {
  let current = expression.trim();
  while (current.startsWith('(') && current.endsWith(')')) {
    let depth = 0;
    let balanced = true;
    for (let index = 0; index < current.length; index += 1) {
      const char = current[index];
      if (char === '(') {
        depth += 1;
      } else if (char === ')') {
        depth -= 1;
        if (depth === 0 && index < current.length - 1) {
          balanced = false;
          break;
        }
      }
    }
    if (!balanced) {
      break;
    }
    current = current.slice(1, -1).trim();
  }
  return current;
}

function expressionAllowed(expression: string): boolean {
  const normalized = stripOuterParentheses(expression);
  const orParts = splitTopLevel(normalized, ' OR ');
  if (orParts.length > 1) {
    return orParts.some((part) => expressionAllowed(part));
  }
  const andParts = splitTopLevel(normalized, ' AND ');
  if (andParts.length > 1) {
    return andParts.every((part) => expressionAllowed(part));
  }
  return STANDARD_LICENSES.has(normalizeToken(normalized.trim()));
}

function expressionUsesReviewedException(expression: string): boolean {
  const normalized = stripOuterParentheses(expression);
  const orParts = splitTopLevel(normalized, ' OR ');
  if (orParts.length > 1) {
    return orParts.some((part) => expressionAllowed(part) && expressionUsesReviewedException(part));
  }
  const andParts = splitTopLevel(normalized, ' AND ');
  if (andParts.length > 1) {
    return andParts.some((part) => expressionUsesReviewedException(part));
  }
  return REVIEWED_EXCEPTIONS.has(normalizeToken(normalized.trim()));
}

function readLicenseExpression(entry: RawLicenseEntry): string {
  const licenses = entry.licenses;
  if (typeof licenses === 'string') {
    return licenses.trim() || 'UNKNOWN';
  }
  if (Array.isArray(licenses)) {
    return (
      licenses
        .map((item) => String(item).trim())
        .filter(Boolean)
        .join(' OR ') || 'UNKNOWN'
    );
  }
  if (licenses && typeof licenses === 'object' && licenses.type) {
    return String(licenses.type).trim() || 'UNKNOWN';
  }
  return 'UNKNOWN';
}

function readRootPackage(): PackageJsonShape {
  return JSON.parse(
    readFileSync(resolve(process.cwd(), 'package.json'), 'utf8'),
  ) as PackageJsonShape;
}

function collectDirectPaths(root: PackageJsonShape): Map<string, string> {
  const result = new Map<string, string>();
  const declared = {
    ...(root.dependencies ?? {}),
    ...(root.devDependencies ?? {}),
  };
  for (const name of Object.keys(declared)) {
    const packagePath = resolve(process.cwd(), 'node_modules', name);
    if (existsSync(packagePath)) {
      result.set(packagePath, name);
    }
  }
  return result;
}

/**
 * Collects lockfile-backed license data for direct and transitive dependencies.
 *
 * The report excludes no installed package; the project package itself is
 * marked as such instead of counting as a third-party license failure.
 */
export function collectLicenseEntries(): {
  root: PackageJsonShape;
  entries: LicenseEntry[];
} {
  const root = readRootPackage();
  const cli = resolve(process.cwd(), 'node_modules/.bin/license-checker-rseidelsohn');
  const output = execFileSync(cli, ['--json', '--start', process.cwd()], {
    cwd: process.cwd(),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  const raw = JSON.parse(output) as Record<string, RawLicenseEntry>;
  const directPaths = collectDirectPaths(root);
  const entries: LicenseEntry[] = [];

  for (const [key, value] of Object.entries(raw)) {
    const separator = key.lastIndexOf('@');
    const name = separator > 0 ? key.slice(0, separator) : key;
    const version = separator > 0 ? key.slice(separator + 1) : '';
    const license = readLicenseExpression(value);
    const path = value.path ? resolve(value.path) : '';
    const isProjectPackage =
      name === root.name && version === root.version && path === resolve(process.cwd());
    const relationship = directPaths.has(path) ? 'direct' : 'transitive';
    const allowed =
      isProjectPackage || expressionAllowed(license) || expressionUsesReviewedException(license);
    let review: LicenseEntry['review'] = 'rejected';
    if (isProjectPackage) {
      review = 'project_package';
    } else if (expressionAllowed(license)) {
      review =
        /(OR|AND)/.test(license) || TOKEN_ALIASES[stripOuterParentheses(license)]
          ? 'dual_license'
          : 'standard';
    } else if (expressionUsesReviewedException(license)) {
      review = 'reviewed_exception';
    }
    entries.push({
      name,
      version,
      license,
      relationship,
      path,
      isProjectPackage,
      allowed,
      review,
    });
  }

  entries.sort((left, right) =>
    left.name === right.name
      ? left.version.localeCompare(right.version)
      : left.name.localeCompare(right.name),
  );
  return { root, entries };
}

/** Renders the committed audit report from evaluated license entries. */
export function renderLicenseReport(
  root: PackageJsonShape,
  entries: LicenseEntry[],
  verificationDate: string,
): string {
  const thirdParty = entries.filter((entry) => !entry.isProjectPackage);
  const direct = thirdParty.filter((entry) => entry.relationship === 'direct').length;
  const exceptions = thirdParty.filter((entry) => entry.review === 'reviewed_exception');
  const rejected = thirdParty.filter((entry) => !entry.allowed);
  const lines: string[] = [
    '# 依赖许可证清单',
    '',
    `- 项目：\`${root.name ?? 'unknown'}@${root.version ?? '0.0.0'}\``,
    `- 核对日期：${verificationDate}`,
    `- 生成工具：\`license-checker-rseidelsohn@4.4.2\`（锁定精确版本；5.x 要求 Node.js ≥24，与项目 Node.js 22.24.0 不兼容）`,
    '- 生成命令：`npm run license:report`',
    '- 机器可读结果：`output/dependency_report/licenses.json`（本地证据，不入库）',
    '- 策略依据：`docs/dependency_and_license_policy.md`；例外与复核记录见 `docs/documentation_and_decision_records.md` 的 ADR-0015',
    '',
    '## 汇总',
    '',
    `- 第三方依赖条目：${thirdParty.length}（直接依赖 ${direct}，传递依赖 ${thirdParty.length - direct}）`,
    `- 未批准许可证：${rejected.length}`,
    `- 已评审例外：${exceptions.length}`,
    '',
  ];

  if (rejected.length > 0) {
    lines.push('## 未批准许可证', '');
    for (const entry of rejected) {
      lines.push(`- \`${entry.name}@${entry.version}\` — ${entry.license}`);
    }
    lines.push('');
  }

  if (exceptions.length > 0) {
    lines.push('## 已评审例外', '');
    for (const entry of exceptions) {
      lines.push(
        `- \`${entry.name}@${entry.version}\` — ${entry.license}；${REVIEW_NOTES[normalizeToken(entry.license)] ?? '按 ADR-0015 评审通过'}`,
      );
    }
    lines.push('');
  }

  lines.push(
    '## 全量清单',
    '',
    '| 包名 | 版本 | 许可证 | 关系 | 核对结论 |',
    '|---|---|---|---|---|',
  );
  for (const entry of thirdParty) {
    const conclusion =
      entry.review === 'reviewed_exception'
        ? '已评审例外'
        : entry.allowed
          ? entry.review === 'dual_license'
            ? '允许（择一宽松分支）'
            : '允许'
          : '未批准';
    lines.push(
      `| \`${entry.name}\` | ${entry.version} | ${entry.license.replace(/\|/g, '\\|')} | ${entry.relationship === 'direct' ? '直接' : '传递'} | ${conclusion} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

/** Returns rejected entries for CLI exit-code decisions. */
export function rejectedEntries(entries: LicenseEntry[]): LicenseEntry[] {
  return entries.filter((entry) => !entry.isProjectPackage && !entry.allowed);
}
