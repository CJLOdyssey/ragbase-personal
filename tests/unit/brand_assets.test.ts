import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateLogoBuffer } from '@/lib/site_config/logo';

const assets = ['default_logo.svg', 'default_favicon.svg'] as const;

describe('默认品牌图形', () => {
  it.each(assets)('%s 使用新版渐变飘带图标并保持可上传校验', async (filename) => {
    const body = await readFile(resolve(process.cwd(), 'assets/logo', filename));
    const svg = body.toString('utf8');

    expect(svg).toContain('linearGradient');
    expect(svg).toContain('#10c8ff');
    expect(svg).toContain('#9a6bff');
    expect(svg).not.toContain('#1f6feb');
    expect(svg).not.toContain('<rect');
    expect(svg.match(/<path/g)).toHaveLength(3);
    expect(validateLogoBuffer(body).format).toBe('svg');
  });
});
