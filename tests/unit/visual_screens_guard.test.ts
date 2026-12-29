import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { triggers } from '../../scripts/visual_states.mjs';

interface ScreensConfig {
  schemaVersion: number;
  viewports: Record<string, { width: number; height: number }>;
  screenViewports: string[];
  stateViewports: string[];
  screens: Array<{ id: string; route: string; trigger: string }>;
  states: Array<{ id: string; route: string; trigger: string }>;
}

const config = JSON.parse(
  readFileSync(resolve(process.cwd(), 'tests/fixtures/ui/screens.json'), 'utf8'),
) as ScreensConfig;

describe('实现视觉基线页面锚层（L2）守卫', () => {
  it('清单为 10 屏 × 3 视口 + 22 状态 × 2 视口 = 74 张', () => {
    expect(config.schemaVersion).toBe(2);
    expect(config.screens).toHaveLength(10);
    expect(config.states).toHaveLength(22);
    expect(config.screenViewports).toEqual([
      'desktop_1440x900',
      'laptop_1280x800',
      'mobile_390x844',
    ]);
    expect(config.stateViewports).toEqual(['desktop_1440x900', 'mobile_390x844']);
    const shots =
      config.screens.length * config.screenViewports.length +
      config.states.length * config.stateViewports.length;
    expect(shots).toBe(74);
  });

  it('一态一条：id 唯一、route 以 / 开头、所有视口已定义', () => {
    const ids = [...config.screens, ...config.states].map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of [...config.screens, ...config.states]) {
      expect(entry.route.startsWith('/')).toBe(true);
      expect(entry.trigger).toBeTruthy();
    }
    for (const viewport of [...config.screenViewports, ...config.stateViewports]) {
      expect(config.viewports[viewport]).toBeTruthy();
      expect(config.viewports[viewport]!.width).toBeGreaterThan(0);
      expect(config.viewports[viewport]!.height).toBeGreaterThan(0);
    }
  });

  it('每个 trigger 都在 visual_states.mjs 注册，且没有未使用的触发', () => {
    const registry = triggers as Record<string, unknown>;
    const used = new Set([...config.screens, ...config.states].map((entry) => entry.trigger));
    for (const name of used) {
      expect(typeof registry[name], `trigger 未实现: ${name}`).toBe('function');
    }
    for (const name of Object.keys(registry)) {
      expect(used.has(name), `trigger 未被 screens.json 引用: ${name}`).toBe(true);
    }
  });

  it('采集目标是实现站点，不再引用原型 HTML', () => {
    const capture = readFileSync(resolve(process.cwd(), 'scripts/capture_ui_baseline.ts'), 'utf8');
    expect(capture).not.toContain('docs/prototype');
    expect(capture).toContain('VISUAL_BASE_URL');
    expect(capture).toContain('computeImplementationFingerprint');
    expect(capture).toContain('visual_states.mjs');
  });

  it('实现指纹口径包含 src / package-lock / 构建产物 / 渲染配置', () => {
    const fingerprint = readFileSync(
      resolve(process.cwd(), 'scripts/visual_fingerprint.mjs'),
      'utf8',
    );
    expect(fingerprint).toContain("walkFiles(root, 'src')");
    expect(fingerprint).toContain("'package-lock.json'");
    expect(fingerprint).toContain('.next/app-path-routes-manifest.json');
    expect(fingerprint).toContain('docs/ui/design_tokens.json');
  });

  it('实现指纹的哈希输出是十六进制摘要而非对象字符串', () => {
    const fingerprint = readFileSync(
      resolve(process.cwd(), 'scripts/visual_fingerprint.mjs'),
      'utf8',
    );
    expect(fingerprint).toContain("hash.digest('hex')");
    expect(fingerprint).not.toContain("toString('hex')");
  });

  it('computeImplementationFingerprint 输出 64 位十六进制且无 .next 时 buildHash 为空串摘要', async () => {
    const { execFileSync } = await import('node:child_process');
    const script = [
      "import { computeImplementationFingerprint } from './scripts/visual_fingerprint.mjs';",
      'const fp = computeImplementationFingerprint(process.cwd());',
      'console.log(JSON.stringify(fp));',
    ].join('\n');
    const output = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const fp = JSON.parse(output.trim().split('\n').pop() ?? '{}');
    const hex64 = /^[0-9a-f]{64}$/;
    expect(fp.sourceHash).toMatch(hex64);
    expect(fp.lockfileHash).toMatch(hex64);
    expect(fp.configHash).toMatch(hex64);
    expect(fp.buildHash).toMatch(hex64);
    expect(fp.fingerprint).toMatch(hex64);
    for (const value of [fp.sourceHash, fp.lockfileHash, fp.configHash, fp.buildHash]) {
      expect(value).not.toContain('[object Object]');
    }
  });

  it('CI 同机差分的 base worktree 在 worktree 内准备 node_modules（不越界软链）', () => {
    const ci = readFileSync(resolve(process.cwd(), 'scripts/visual_ci_diff.mjs'), 'utf8');
    expect(ci).not.toContain('symlinkSync');
    expect(ci).toContain("['-al', resolve(ROOT, 'node_modules')");
    expect(ci).toContain("TZ: 'Asia/Shanghai'");
    expect(ci).toContain('return await fn();');
  });

  it('screens.json 的固定实体路由对应实现种子 ID', () => {
    const routes = [...config.screens, ...config.states].map((entry) => entry.route);
    expect(routes).toContain('/chat/00000000-0000-4000-8000-000000000301');
    expect(routes).toContain('/knowledge-bases/00000000-0000-4000-8000-000000000201');
  });
});
