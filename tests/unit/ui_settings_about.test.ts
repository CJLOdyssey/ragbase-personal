import { describe, expect, it } from 'vitest';
import {
  GENERAL_SETTINGS_DEFAULTS,
  aboutHeading,
  buildAboutRows,
  buildGeneralSettingsPatch,
  countDirtyGeneralSettings,
  detectMacPlatform,
  formatSettingsDirtyText,
  nextTheme,
  parseGeneralSettings,
  sendModeButtonLabel,
} from '@/lib/ui/settings_general';

describe('general settings helpers', () => {
  it('keeps documented defaults for missing or invalid payloads', () => {
    expect(parseGeneralSettings(undefined)).toEqual(GENERAL_SETTINGS_DEFAULTS);
    expect(
      parseGeneralSettings({
        theme: 'neon',
        font_size: 99,
        send_mode: 'space',
        accent: 'green',
        reduce_motion: 'yes',
      }),
    ).toEqual(GENERAL_SETTINGS_DEFAULTS);
  });

  it('accepts valid persisted values and computes only changed patch fields', () => {
    const saved = {
      theme: 'light' as const,
      font_size: 14,
      send_mode: 'enter' as const,
      accent: 'blue' as const,
      reduce_motion: false,
    };
    const draft = {
      ...saved,
      theme: 'dark' as const,
      send_mode: 'ctrl_enter' as const,
      reduce_motion: true,
    };
    expect(parseGeneralSettings(draft)).toEqual(draft);
    expect(countDirtyGeneralSettings(saved, draft)).toBe(3);
    expect(buildGeneralSettingsPatch(saved, draft)).toEqual({
      theme: 'dark',
      send_mode: 'ctrl_enter',
      reduce_motion: true,
    });
    expect(buildGeneralSettingsPatch(saved, saved)).toEqual({});
    expect(formatSettingsDirtyText(0)).toBe('设置已保存');
    expect(formatSettingsDirtyText(3)).toBe('已更改 3 项');
  });

  it('toggles theme and localizes platform shortcut labels', () => {
    expect(nextTheme('light')).toBe('dark');
    expect(nextTheme('dark')).toBe('light');
    expect(sendModeButtonLabel('enter', false)).toBe('Enter 发送');
    expect(sendModeButtonLabel('ctrl_enter', false)).toBe('Ctrl + Enter 发送');
    expect(sendModeButtonLabel('ctrl_enter', true)).toBe('⌘ + Enter 发送');
    expect(detectMacPlatform('MacIntel')).toBe(true);
    expect(detectMacPlatform('Linux x86_64')).toBe(false);
    expect(detectMacPlatform(undefined)).toBe(false);
  });
});

describe('about page rows', () => {
  it('uses runtime version and default public policy links when site config is empty', () => {
    const rows = buildAboutRows(
      { site_name: '个人知识库', icp_number: null, privacy_policy_url: null, terms_url: null },
      '0.1.0',
    );
    expect(rows.find((row) => row.label === '版本')?.value).toBe('v0.1.0 · 会话闭环与多库检索');
    expect(rows.some((row) => row.label === '备案信息')).toBe(false);
    expect(rows.find((row) => row.label === '协议与政策')?.links).toEqual([
      { label: '隐私政策', href: '/privacy' },
      { label: '用户协议', href: '/terms' },
    ]);
    expect(rows.map((row) => row.label)).toEqual([
      '版本',
      '定位',
      '数据存储',
      '导入格式',
      '搜索方式',
      '对话模型',
      '隐私说明',
      '协议与政策',
    ]);
  });

  it('shows ICP and preserves safe configured links with fallback for dangerous values', () => {
    const rows = buildAboutRows(
      {
        site_name: 'FastGPT',
        icp_number: '粤ICP备00000000号-1',
        privacy_policy_url: 'https://example.test/privacy',
        terms_url: 'javascript:alert(1)',
      },
      '0.1.0',
    );
    expect(rows.find((row) => row.label === '备案信息')?.value).toBe('粤ICP备00000000号-1');
    const links = rows.find((row) => row.label === '协议与政策')?.links ?? [];
    expect(links).toEqual([
      { label: '隐私政策', href: 'https://example.test/privacy' },
      { label: '用户协议', href: '/terms' },
    ]);
    expect(aboutHeading(' FastGPT ')).toBe('关于 FastGPT');
    expect(aboutHeading('   ')).toBe('关于 RagBase');
  });
});
