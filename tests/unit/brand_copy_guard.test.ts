import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Static guard: retired brand names must never come back into shipped source,
 * copy or logo assets.
 *
 * This layer deliberately does NOT read the database. The runtime brand name is
 * owned by `site_config.site_name` and is asserted by the content-level E2E
 * spec (`tests/e2e/brand_and_copy.spec.ts`) — a static scan cannot see it.
 */
const RETIRED_BRAND_TERMS = ['FastGPT', 'fastgpt'] as const;

const SOURCE_ROOTS = ['src', 'assets'] as const;
const SOURCE_EXTENSIONS = ['.ts', '.tsx', '.css', '.svg', '.json', '.md'] as const;

async function collectFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) {
        continue;
      }
      files.push(...(await collectFiles(full)));
      continue;
    }
    if (SOURCE_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) {
      files.push(full);
    }
  }
  return files;
}

describe('品牌文案静态守卫', () => {
  it('src 与 assets 中不得出现已退役品牌名', async () => {
    const root = process.cwd();
    const hits: string[] = [];

    for (const dir of SOURCE_ROOTS) {
      for (const file of await collectFiles(resolve(root, dir))) {
        const body = await readFile(file, 'utf8');
        for (const term of RETIRED_BRAND_TERMS) {
          if (body.includes(term)) {
            hits.push(`${file.slice(root.length + 1)} → ${term}`);
          }
        }
      }
    }

    expect(hits, `发现退役品牌名引用：\n${hits.join('\n')}`).toEqual([]);
  });
});
