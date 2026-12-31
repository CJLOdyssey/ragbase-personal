/**
 * 设置中心 v7 纯函数与数据约定：文案语言、主题/发送方式映射、表单校验、
 * 偏好差异补丁与资源限制；复用于账号页、偏好页与单元测试。
 */
import { validateNewPassword } from './auth_form';
import { SETTINGS_TIMEZONES, timezoneName } from '@/lib/settings/timezones';
import type { SettingsLanguage } from './settings_v7_text';

export type { SettingsLanguage } from './settings_v7_text';

export type SettingsTheme = 'light' | 'dark' | 'system';
export type SettingsSendModeUi = 'enter' | 'ctrlEnter';
export type SettingsSendModeApi = 'enter' | 'ctrl_enter';
export type SettingsAccent = 'indigo' | 'blue' | 'teal' | 'violet' | 'rose';

export interface SettingsPreferencesDto {
  theme: SettingsTheme;
  font_size: number;
  send_mode: SettingsSendModeApi;
  accent: SettingsAccent;
  reduce_motion: boolean;
  language: SettingsLanguage;
  timezone: string;
}

export type SettingsPreferencesPatch = Partial<SettingsPreferencesDto>;

export interface SettingsAccountProfile {
  display_name: string;
  email: string;
  avatar: string | null;
  has_password: boolean;
}

export const SETTINGS_LANGUAGE_OPTIONS: readonly { value: SettingsLanguage; label: string }[] = [
  { value: 'zh-CN', label: '简体中文' },
  { value: 'zh-TW', label: '繁體中文' },
  { value: 'en-US', label: 'English' },
];

export const SETTINGS_THEME_OPTIONS: readonly {
  value: SettingsTheme;
  labelKey: 'themeLight' | 'themeDark' | 'themeSystem';
}[] = [
  { value: 'light', labelKey: 'themeLight' },
  { value: 'dark', labelKey: 'themeDark' },
  { value: 'system', labelKey: 'themeSystem' },
];

export const SETTINGS_FONT_SIZE_MIN = 12;
export const SETTINGS_FONT_SIZE_MAX = 20;
export const SETTINGS_DISPLAY_NAME_MAX = 40;
export const SETTINGS_AVATAR_SOURCE_MAX_BYTES = 5 * 1024 * 1024;
export const SETTINGS_AVATAR_OUTPUT_SIZE = 256;
export const SETTINGS_AVATAR_OUTPUT_QUALITY = 0.85;
export const SETTINGS_TIMEZONE_RESULT_LIMIT = 80;

export const SETTINGS_PREFERENCES_DEFAULTS: Readonly<SettingsPreferencesDto> = {
  theme: 'light',
  font_size: 14,
  send_mode: 'enter',
  accent: 'blue',
  reduce_motion: false,
  language: 'zh-CN',
  timezone: 'Asia/Shanghai',
};

const THEMES: readonly SettingsTheme[] = ['light', 'dark', 'system'];
const LANGUAGES: readonly SettingsLanguage[] = ['zh-CN', 'zh-TW', 'en-US'];
const SEND_MODES: readonly SettingsSendModeApi[] = ['enter', 'ctrl_enter'];
const ACCENTS: readonly SettingsAccent[] = ['indigo', 'blue', 'teal', 'violet', 'rose'];

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Defensively parses a preferences DTO, falling back per-field to documented defaults. */
export function parseSettingsPreferences(raw: unknown): SettingsPreferencesDto {
  if (!isObject(raw)) {
    return { ...SETTINGS_PREFERENCES_DEFAULTS };
  }
  const theme = THEMES.includes(raw.theme as SettingsTheme)
    ? (raw.theme as SettingsTheme)
    : SETTINGS_PREFERENCES_DEFAULTS.theme;
  const fontSize =
    typeof raw.font_size === 'number' &&
    Number.isInteger(raw.font_size) &&
    raw.font_size >= SETTINGS_FONT_SIZE_MIN &&
    raw.font_size <= SETTINGS_FONT_SIZE_MAX
      ? raw.font_size
      : SETTINGS_PREFERENCES_DEFAULTS.font_size;
  const sendMode = SEND_MODES.includes(raw.send_mode as SettingsSendModeApi)
    ? (raw.send_mode as SettingsSendModeApi)
    : SETTINGS_PREFERENCES_DEFAULTS.send_mode;
  const accent = ACCENTS.includes(raw.accent as SettingsAccent)
    ? (raw.accent as SettingsAccent)
    : SETTINGS_PREFERENCES_DEFAULTS.accent;
  const reduceMotion =
    typeof raw.reduce_motion === 'boolean'
      ? raw.reduce_motion
      : SETTINGS_PREFERENCES_DEFAULTS.reduce_motion;
  const language = LANGUAGES.includes(raw.language as SettingsLanguage)
    ? (raw.language as SettingsLanguage)
    : SETTINGS_PREFERENCES_DEFAULTS.language;
  const timezone =
    typeof raw.timezone === 'string' &&
    SETTINGS_TIMEZONES.some((item) => item.value === raw.timezone)
      ? raw.timezone
      : SETTINGS_PREFERENCES_DEFAULTS.timezone;
  return {
    theme,
    font_size: fontSize,
    send_mode: sendMode,
    accent,
    reduce_motion: reduceMotion,
    language,
    timezone,
  };
}

/** Defensively parses the account profile DTO returned by the server. */
export function parseSettingsAccountProfile(raw: unknown): SettingsAccountProfile {
  if (!isObject(raw)) {
    return { display_name: '', email: '', avatar: null, has_password: false };
  }
  return {
    display_name: typeof raw.display_name === 'string' ? raw.display_name : '',
    email: typeof raw.email === 'string' ? raw.email : '',
    avatar: typeof raw.avatar === 'string' && raw.avatar ? raw.avatar : null,
    has_password: raw.has_password === true,
  };
}

/** Resolves the effective light/dark theme for the `system` preference. */
export function resolveSettingsTheme(
  theme: SettingsTheme,
  systemPrefersDark: boolean,
): 'light' | 'dark' {
  if (theme === 'system') {
    return systemPrefersDark ? 'dark' : 'light';
  }
  return theme;
}

/** Maps the persisted API send-mode enum to the prototype UI option value. */
export function toSettingsSendModeUi(mode: SettingsSendModeApi): SettingsSendModeUi {
  return mode === 'ctrl_enter' ? 'ctrlEnter' : 'enter';
}

/** Maps the prototype UI send-mode option value to the persisted API enum. */
export function toSettingsSendModeApi(mode: SettingsSendModeUi): SettingsSendModeApi {
  return mode === 'ctrlEnter' ? 'ctrl_enter' : 'enter';
}

/** Validates a profile display name; returns a settings text key or null when valid. */
export function validateSettingsDisplayName(value: string): 'nameEmpty' | 'nameTooLong' | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'nameEmpty';
  }
  if (trimmed.length > SETTINGS_DISPLAY_NAME_MAX) {
    return 'nameTooLong';
  }
  return null;
}

/** Validates a picked avatar source file; returns a settings text key or null when valid. */
export function validateSettingsAvatarFile(
  file: { type: string; size: number } | null | undefined,
): 'avatarType' | 'avatarSize' | null {
  if (!file || !/^image\//.test(file.type)) {
    return 'avatarType';
  }
  if (file.size > SETTINGS_AVATAR_SOURCE_MAX_BYTES) {
    return 'avatarSize';
  }
  return null;
}

/**
 * Validates the password modal against the real backend policy.
 * Empty/confirm checks keep prototype feedback; the strength check reuses the
 * shared 12–128 password policy so the client never accepts what the server rejects.
 */
export function validateSettingsPasswordForm(input: {
  hasPassword: boolean;
  current: string;
  next: string;
  confirm: string;
  email: string;
  messages: { passwordRequiredCurrent: string; passwordEmpty: string; passwordNotEqual: string };
}): string | null {
  if (input.hasPassword && !input.current) {
    return input.messages.passwordRequiredCurrent;
  }
  if (!input.next.trim()) {
    return input.messages.passwordEmpty;
  }
  const policyError = validateNewPassword(input.next, input.email);
  if (policyError) {
    return policyError;
  }
  return input.next !== input.confirm ? input.messages.passwordNotEqual : null;
}

/** Builds a strict partial PATCH payload containing only changed preference fields. */
export function buildSettingsPreferencesPatch(
  saved: SettingsPreferencesDto,
  next: SettingsPreferencesDto,
): SettingsPreferencesPatch {
  const patch: SettingsPreferencesPatch = {};
  if (next.theme !== saved.theme) patch.theme = next.theme;
  if (next.font_size !== saved.font_size) patch.font_size = next.font_size;
  if (next.send_mode !== saved.send_mode) patch.send_mode = next.send_mode;
  if (next.accent !== saved.accent) patch.accent = next.accent;
  if (next.reduce_motion !== saved.reduce_motion) patch.reduce_motion = next.reduce_motion;
  if (next.language !== saved.language) patch.language = next.language;
  if (next.timezone !== saved.timezone) patch.timezone = next.timezone;
  return patch;
}

/** Filters the timezone list like the prototype (case-insensitive name/value search, first 80). */
export function filterSettingsTimezones(query: string) {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? SETTINGS_TIMEZONES.filter((item) => `${item.name} ${item.value}`.toLowerCase().includes(q))
    : SETTINGS_TIMEZONES;
  return filtered.slice(0, SETTINGS_TIMEZONE_RESULT_LIMIT);
}

export { timezoneName };
