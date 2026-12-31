import { describe, expect, it } from 'vitest';
import {
  GENERAL_SETTINGS_DEFAULTS,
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
