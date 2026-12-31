import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  SETTINGS_DISPLAY_NAME_MAX,
  SETTINGS_PREFERENCES_DEFAULTS,
  buildSettingsPreferencesPatch,
  filterSettingsTimezones,
  parseSettingsAccountProfile,
  parseSettingsPreferences,
  resolveSettingsTheme,
  timezoneName,
  toSettingsSendModeApi,
  toSettingsSendModeUi,
  validateSettingsAvatarFile,
  validateSettingsDisplayName,
  validateSettingsPasswordForm,
} from '@/lib/ui/settings_v7';
import { settingsText } from '@/lib/ui/settings_v7_text';
import { SETTINGS_TIMEZONES, isSettingsTimezone } from '@/lib/settings/timezones';
import { normalizeAvatarInput, normalizeDisplayNameInput } from '@/lib/settings/account';

const VALID_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const PASSWORD_MESSAGES = {
  passwordRequiredCurrent: '请输入原密码',
  passwordEmpty: '密码不能为空',
  passwordNotEqual: '两个密码不相同',
};

describe('settings v7 preference parsing and mapping', () => {
  it('falls back to documented defaults for malformed DTOs', () => {
    expect(parseSettingsPreferences(undefined)).toEqual(SETTINGS_PREFERENCES_DEFAULTS);
    expect(
      parseSettingsPreferences({
        theme: 'neon',
        font_size: 99,
        send_mode: 'space',
        accent: 'green',
        reduce_motion: 'yes',
        language: 'fr-FR',
        timezone: 'Mars/Olympus',
      }),
    ).toEqual(SETTINGS_PREFERENCES_DEFAULTS);
  });

  it('accepts valid persisted values including system theme, language and timezone', () => {
    const raw = {
      theme: 'system',
      font_size: 18,
      send_mode: 'ctrl_enter',
      accent: 'teal',
      reduce_motion: true,
      language: 'en-US',
      timezone: 'Asia/Tokyo',
    };
    expect(parseSettingsPreferences(raw)).toEqual(raw);
    expect(timezoneName('Asia/Tokyo')).toContain('Tokyo');
    expect(isSettingsTimezone('Asia/Tokyo')).toBe(true);
    expect(isSettingsTimezone('Not/AZone')).toBe(false);
    expect(SETTINGS_TIMEZONES.some((item) => item.value === 'Asia/Shanghai')).toBe(true);
  });

  it('maps themes and send-mode enums between prototype UI and API values', () => {
    expect(resolveSettingsTheme('light', true)).toBe('light');
    expect(resolveSettingsTheme('dark', false)).toBe('dark');
    expect(resolveSettingsTheme('system', true)).toBe('dark');
    expect(resolveSettingsTheme('system', false)).toBe('light');
    expect(toSettingsSendModeUi('enter')).toBe('enter');
    expect(toSettingsSendModeUi('ctrl_enter')).toBe('ctrlEnter');
    expect(toSettingsSendModeApi('ctrlEnter')).toBe('ctrl_enter');
    expect(toSettingsSendModeApi('enter')).toBe('enter');
  });

  it('builds a strict patch containing only changed fields', () => {
    const saved = { ...SETTINGS_PREFERENCES_DEFAULTS };
    const next = {
      ...saved,
      theme: 'dark' as const,
      font_size: 16,
      language: 'zh-TW' as const,
      timezone: 'Asia/Tokyo',
    };
    expect(buildSettingsPreferencesPatch(saved, next)).toEqual({
      theme: 'dark',
      font_size: 16,
      language: 'zh-TW',
      timezone: 'Asia/Tokyo',
    });
    expect(buildSettingsPreferencesPatch(saved, saved)).toEqual({});
  });

  it('filters timezones case-insensitively and caps results at 80', () => {
    expect(filterSettingsTimezones('')).toHaveLength(80);
    const tokyo = filterSettingsTimezones('tokyo');
    expect(tokyo.some((item) => item.value === 'Asia/Tokyo')).toBe(true);
    expect(filterSettingsTimezones('zzzz-no-such-zone')).toEqual([]);
  });

  it('parses account profiles defensively', () => {
    expect(parseSettingsAccountProfile(null)).toEqual({
      display_name: '',
      email: '',
      avatar: null,
      has_password: false,
    });
    expect(
      parseSettingsAccountProfile({
        display_name: '林知远',
        email: 'admin@acme.com',
        avatar: 'data:image/jpeg;base64,abc',
        has_password: true,
      }),
    ).toEqual({
      display_name: '林知远',
      email: 'admin@acme.com',
      avatar: 'data:image/jpeg;base64,abc',
      has_password: true,
    });
  });
});

describe('settings v7 account form validation', () => {
  it('validates display names against the prototype 1–40 rule', () => {
    expect(validateSettingsDisplayName('   ')).toBe('nameEmpty');
    expect(validateSettingsDisplayName('a'.repeat(SETTINGS_DISPLAY_NAME_MAX + 1))).toBe(
      'nameTooLong',
    );
    expect(validateSettingsDisplayName('  林知远  ')).toBeNull();
    expect(normalizeDisplayNameInput('  林知远  ')).toBe('林知远');
    expect(() => normalizeDisplayNameInput('   ')).toThrow('请求参数校验失败');
    expect(() => normalizeDisplayNameInput('a'.repeat(SETTINGS_DISPLAY_NAME_MAX + 1))).toThrow(
      '请求参数校验失败',
    );
  });

  it('validates avatar source files and stored data URLs', () => {
    expect(validateSettingsAvatarFile(null)).toBe('avatarType');
    expect(validateSettingsAvatarFile({ type: 'application/pdf', size: 10 })).toBe('avatarType');
    expect(validateSettingsAvatarFile({ type: 'image/png', size: 6 * 1024 * 1024 })).toBe(
      'avatarSize',
    );
    expect(validateSettingsAvatarFile({ type: 'image/png', size: 1024 })).toBeNull();

    expect(normalizeAvatarInput(null)).toBeNull();
    expect(normalizeAvatarInput(VALID_PNG)).toBe(VALID_PNG);
    expect(() => normalizeAvatarInput('https://example.test/a.png')).toThrow('请求参数校验失败');
    expect(() => normalizeAvatarInput('data:image/gif;base64,AAAA')).toThrow('请求参数校验失败');
    expect(() => normalizeAvatarInput('data:image/png;base64,AAAAAAAAAAAAAAAA')).toThrow(
      '请求参数校验失败',
    );
  });

  it('validates the password modal against the shared real password policy', () => {
    const base = {
      hasPassword: true,
      current: 'OldPassword-2026',
      next: 'NewPassword-2026',
      confirm: 'NewPassword-2026',
      email: 'admin@acme.com',
      messages: PASSWORD_MESSAGES,
    };
    expect(validateSettingsPasswordForm({ ...base, current: '' })).toBe('请输入原密码');
    expect(validateSettingsPasswordForm({ ...base, next: '   ' })).toBe('密码不能为空');
    expect(validateSettingsPasswordForm({ ...base, next: 'Test1234', confirm: 'Test1234' })).toBe(
      '密码长度需为 12–128 位',
    );
    expect(validateSettingsPasswordForm({ ...base, confirm: 'OtherPassword-2026' })).toBe(
      '两个密码不相同',
    );
    expect(validateSettingsPasswordForm(base)).toBeNull();
    expect(
      validateSettingsPasswordForm({
        ...base,
        hasPassword: false,
        current: '',
        next: 'NewPassword-2026',
        confirm: 'NewPassword-2026',
      }),
    ).toBeNull();
  });

  it('provides locked-prototype copy in all three settings languages', () => {
    expect(settingsText('zh-CN', 'accountTitle')).toBe('个人资料与账号');
    expect(settingsText('zh-TW', 'navPreferences')).toBe('偏好設定');
    expect(settingsText('en-US', 'prefsTitle')).toBe('Preferences');
    expect(settingsText('en-US', 'settingsSaved')).toBe('Settings saved');
  });
});

describe('settings v7 static contract', () => {
  const accountClient = readFileSync(
    'src/app/(app)/settings/account/settings_account_client.tsx',
    'utf8',
  );
  const prefsClient = readFileSync(
    'src/app/(app)/settings/preferences/settings_preferences_client.tsx',
    'utf8',
  );
  const dataPage = readFileSync('src/app/(app)/settings/data/page.tsx', 'utf8');
  const dataClient = readFileSync('src/app/(app)/settings/data/settings_data_client.tsx', 'utf8');
  const css = readFileSync('src/components/settings/settings_v7.css', 'utf8');

  it('wires account and preferences pages to real APIs without localStorage business state', () => {
    expect(accountClient).toContain('/api/v1/settings/profile');
    expect(accountClient).toContain('/api/v1/auth/password');
    expect(prefsClient).toContain('/api/v1/settings/general');
    expect(accountClient).not.toContain('localStorage');
    expect(prefsClient).not.toContain("localStorage.setItem('ragbase_settings");
  });

  it('keeps settings v7 styles free of hex colors and mobile save bar fixed', () => {
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).toContain('.rb-settings-save-bar');
    expect(css).toContain('env(safe-area-inset-bottom');
  });

  it('ports the v7 data page styles with semantic tokens only', () => {
    for (const selector of [
      '.rb-settings-v7 .switch',
      '.rb-settings-v7 .backup-actions',
      '.rb-settings-v7 .backup-note',
      '.rb-settings-v7 .backup-file-box',
      '.rb-settings-v7 .trash-toolbar',
      '.rb-settings-v7 .filter-chip',
      '.rb-settings-v7 .trash-item',
      '.rb-settings-v7 .trash-actions',
      '.rb-settings-v7 .empty-state',
      '.rb-settings-v7 .danger-card',
      '.rb-settings-v7 .warning-list',
      '.rb-settings-v7 .check-row',
      '.rb-settings-v7 .code-row',
      '.rb-settings-v7 .deleted-state',
      '.rb-settings-v7 .deleted-icon',
    ]) {
      expect(css, `缺少数据页样式: ${selector}`).toContain(selector);
    }
    expect(css).toContain('.rb-settings-v7 .settings-row.settings-row--inline-control');
  });

  it('renders the data page through SettingsV7Shell with real APIs only', () => {
    expect(dataPage).toContain('language={settings.language}');
    expect(dataClient).toContain('<SettingsV7Shell section="data"');
    for (const endpoint of [
      "'/api/v1/backups'",
      "'/api/v1/backups/import'",
      "'/api/v1/trash'",
      "'/api/v1/trash/restore'",
      "'/api/v1/trash/purge'",
      "'/api/v1/trash/empty'",
      "'/api/v1/auth/email-code'",
      "'/api/v1/account/delete'",
    ]) {
      expect(dataClient, `数据页未接真实接口: ${endpoint}`).toContain(endpoint);
    }
    // 演示数据/假保存不得回流，删除成功态必须来自真实注销结果。
    expect(dataClient).not.toContain('客服话术知识库');
    expect(dataClient).not.toContain('setTimeout(() => setModal(null)');
    expect(dataClient).toContain("setModal({ type: 'deleteAccount' })");
    expect(dataClient).toContain('setDeleted(true)');
  });

  it('removes legacy settings routes, memory remnants and old page styles', () => {
    expect(existsSync('src/app/(app)/settings/general/page.tsx')).toBe(false);
    expect(existsSync('src/app/(app)/settings/memory/page.tsx')).toBe(false);
    expect(readFileSync('src/lib/ui/routes.ts', 'utf8')).not.toContain("'/settings/memory'");
    expect(readFileSync('src/lib/ui/routes.ts', 'utf8')).not.toContain("'/settings/general'");
    expect(readFileSync('src/lib/ui/routes.ts', 'utf8')).not.toContain("'/memories'");
    const globals = readFileSync('src/app/globals.css', 'utf8');
    expect(globals).not.toContain('.rag-settings-');
    expect(globals).not.toContain('.rag-data-');
    expect(globals).not.toContain('.rag-memory-');
    // 数据页不展示长期记忆回收站条目。
    expect(dataClient).not.toContain('memories');
    expect(dataClient).not.toContain('长期记忆');
  });
});
