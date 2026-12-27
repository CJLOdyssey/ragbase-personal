import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = process.cwd();
const TEXT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.md',
  '.yaml',
  '.yml',
  '.sql',
  '.sh',
  '.css',
  '.example',
]);

interface SecretPattern {
  name: string;
  pattern: RegExp;
}

const SECRET_PATTERNS: SecretPattern[] = [
  { name: 'private_key_block', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { name: 'provider_secret_key', pattern: /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/g },
  { name: 'alibaba_access_key', pattern: /LTAI[0-9A-Za-z]{12,}/g },
  { name: 'github_token', pattern: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g },
  { name: 'aws_access_key', pattern: /\bAKIA[0-9A-Z]{16}\b/g },
];

function trackedOrPendingFiles(): string[] {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
}

function isTextCandidate(filePath: string): boolean {
  if (filePath.startsWith('docs/prototype/')) {
    return false;
  }
  if (filePath === 'package-lock.json' || filePath.endsWith('.min.js')) {
    return false;
  }
  const lower = filePath.toLowerCase();
  const base = lower.split('/').at(-1) ?? '';
  if (base.startsWith('.env.') && base !== '.env.example') {
    return false;
  }
  if (lower.endsWith('.json') || lower.endsWith('.md')) {
    return true;
  }
  const dotIndex = base.lastIndexOf('.');
  return dotIndex >= 0 && TEXT_EXTENSIONS.has(base.slice(dotIndex));
}

function isApprovedPlaceholder(matched: string, line: string): boolean {
  const normalized = `${matched} ${line}`.toLowerCase();
  return (
    normalized.includes('placeholder') ||
    normalized.includes('visual-baseline') ||
    normalized.includes('replace_with')
  );
}

function walkSourceFiles(directory: string): string[] {
  const output: string[] = [];
  for (const entry of execFileSync('find', [directory, '-type', 'f'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean)) {
    if (/\.(?:tsx?|jsx?)$/.test(entry)) {
      output.push(entry);
    }
  }
  return output.sort();
}

describe('security regression static checks', () => {
  it('keeps local secret files untracked and contains no high-confidence credentials', () => {
    const files = trackedOrPendingFiles();
    expect(files).not.toContain('config/.env.local');

    const failures: string[] = [];
    for (const file of files) {
      if (!isTextCandidate(file)) {
        continue;
      }
      const absolute = resolve(REPO_ROOT, file);
      // 工作树里已删除的文件仍会出现在 git status 列表里，跳过而不报错。
      if (!existsSync(absolute) || !statSync(absolute).isFile()) {
        continue;
      }
      const content = readFileSync(absolute, 'utf8');
      if (content.includes('\0')) {
        continue;
      }
      const lines = content.split('\n');
      for (const { name, pattern } of SECRET_PATTERNS) {
        for (const match of content.matchAll(pattern)) {
          const index = match.index ?? 0;
          const lineNumber = content.slice(0, index).split('\n').length;
          const line = lines[lineNumber - 1] ?? '';
          if (isApprovedPlaceholder(match[0], line)) {
            continue;
          }
          // Never include the matched value in failure output.
          failures.push(`${file}:${lineNumber} (${name})`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it('limits raw HTML injection to the static provider glyph map and protects new-tab links', () => {
    const files = walkSourceFiles('src');
    const rawHtmlFiles: string[] = [];
    const unsafeDomWrites: string[] = [];

    for (const relativePath of files) {
      const content = readFileSync(resolve(REPO_ROOT, relativePath), 'utf8');
      if (content.includes('dangerouslySetInnerHTML')) {
        rawHtmlFiles.push(relativePath);
      }
      if (/\.innerHTML\s*=/.test(content)) {
        unsafeDomWrites.push(relativePath);
      }
    }

    expect(rawHtmlFiles).toEqual(['src/components/model/provider_brand_icon.tsx']);
    expect(unsafeDomWrites).toEqual([]);

    const providerGlyphSource = readFileSync(
      resolve(REPO_ROOT, 'src/components/model/provider_brand_icon.tsx'),
      'utf8',
    );
    expect(providerGlyphSource).toContain('PROVIDER_BRAND_GLYPHS[brandKey]');
    expect(providerGlyphSource).not.toContain('fetch(');

    const targetBlankMismatches: string[] = [];
    for (const relativePath of files) {
      const content = readFileSync(resolve(REPO_ROOT, relativePath), 'utf8');
      const targetBlankCount = content.match(/target="_blank"/g)?.length ?? 0;
      if (targetBlankCount === 0) {
        continue;
      }
      const protectedCount =
        content.match(/target="_blank"[\s\S]{0,240}?rel="noopener noreferrer"/g)?.length ?? 0;
      if (protectedCount !== targetBlankCount) {
        targetBlankMismatches.push(relativePath);
      }
    }
    expect(targetBlankMismatches).toEqual([]);
  });

  it('does not expose server environment variables through NEXT_PUBLIC names', () => {
    // 允许的公开键：仅非敏感的前端展示/阈值配置；其余 NEXT_PUBLIC_ 一律视为泄漏面
    const allowedPublicKeys = new Set([
      'NEXT_PUBLIC_CHAT_SLOW_HINT_MS',
      'NEXT_PUBLIC_SHOW_VERSION',
    ]);
    const files = walkSourceFiles('src');
    const publicEnvFiles = files.filter((relativePath) => {
      const content = readFileSync(resolve(REPO_ROOT, relativePath), 'utf8');
      return [...content.matchAll(/NEXT_PUBLIC_[A-Z0-9_]+/g)].some(
        (m) => !allowedPublicKeys.has(m[0]),
      );
    });
    expect(publicEnvFiles).toEqual([]);

    const exampleEnv = readFileSync(resolve(REPO_ROOT, 'config/.env.example'), 'utf8');
    expect(exampleEnv).not.toMatch(/NEXT_PUBLIC_/);
  });
});
