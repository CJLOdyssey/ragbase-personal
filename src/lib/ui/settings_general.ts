/** Pure helpers for the general settings form and persisted preference payloads. */

export type GeneralTheme = 'light' | 'dark';
export type GeneralSendMode = 'enter' | 'ctrl_enter';
export type GeneralAccent = 'indigo' | 'blue' | 'teal' | 'violet' | 'rose';

export interface GeneralSettings {
  theme: GeneralTheme;
  font_size: number;
  send_mode: GeneralSendMode;
  accent: GeneralAccent;
  reduce_motion: boolean;
}

export const GENERAL_SETTINGS_DEFAULTS: Readonly<GeneralSettings> = {
  theme: 'light',
  font_size: 14,
  send_mode: 'enter',
  accent: 'blue',
  reduce_motion: false,
};

const THEMES: readonly GeneralTheme[] = ['light', 'dark'];
const SEND_MODES: readonly GeneralSendMode[] = ['enter', 'ctrl_enter'];
const ACCENTS: readonly GeneralAccent[] = ['indigo', 'blue', 'teal', 'violet', 'rose'];

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** Defensively parses a settings DTO, falling back per-field to documented defaults. */
export function parseGeneralSettings(raw: unknown): GeneralSettings {
  if (!isObject(raw)) {
    return { ...GENERAL_SETTINGS_DEFAULTS };
  }
  const theme = THEMES.includes(raw.theme as GeneralTheme)
    ? (raw.theme as GeneralTheme)
    : GENERAL_SETTINGS_DEFAULTS.theme;
  const rawFont = raw.font_size;
  const fontSize =
    typeof rawFont === 'number' && Number.isInteger(rawFont) && rawFont >= 12 && rawFont <= 20
      ? rawFont
      : GENERAL_SETTINGS_DEFAULTS.font_size;
  const sendMode = SEND_MODES.includes(raw.send_mode as GeneralSendMode)
    ? (raw.send_mode as GeneralSendMode)
    : GENERAL_SETTINGS_DEFAULTS.send_mode;
  const accent = ACCENTS.includes(raw.accent as GeneralAccent)
    ? (raw.accent as GeneralAccent)
    : GENERAL_SETTINGS_DEFAULTS.accent;
  const reduceMotion =
    typeof raw.reduce_motion === 'boolean'
      ? raw.reduce_motion
      : GENERAL_SETTINGS_DEFAULTS.reduce_motion;
  return { theme, font_size: fontSize, send_mode: sendMode, accent, reduce_motion: reduceMotion };
}

/** Counts fields that differ from the persisted settings snapshot. */
export function countDirtyGeneralSettings(saved: GeneralSettings, draft: GeneralSettings): number {
  let count = 0;
  for (const key of Object.keys(GENERAL_SETTINGS_DEFAULTS) as Array<keyof GeneralSettings>) {
    if (saved[key] !== draft[key]) {
      count += 1;
    }
  }
  return count;
}

/** Builds a strict partial PATCH payload containing only changed fields. */
export function buildGeneralSettingsPatch(
  saved: GeneralSettings,
  draft: GeneralSettings,
): Partial<GeneralSettings> {
  const patch: Partial<GeneralSettings> = {};
  if (draft.theme !== saved.theme) patch.theme = draft.theme;
  if (draft.font_size !== saved.font_size) patch.font_size = draft.font_size;
  if (draft.send_mode !== saved.send_mode) patch.send_mode = draft.send_mode;
  if (draft.accent !== saved.accent) patch.accent = draft.accent;
  if (draft.reduce_motion !== saved.reduce_motion) patch.reduce_motion = draft.reduce_motion;
  return patch;
}

export function formatSettingsDirtyText(dirtyCount: number): string {
  return dirtyCount > 0 ? `已更改 ${dirtyCount} 项` : '设置已保存';
}

export function nextTheme(theme: GeneralTheme): GeneralTheme {
  return theme === 'light' ? 'dark' : 'light';
}

export function detectMacPlatform(platform: string | null | undefined): boolean {
  return /mac|iphone|ipad|ipod/i.test(platform ?? '');
}

/** Labels the second send-mode button for the current platform without changing stored values. */
export function sendModeButtonLabel(mode: GeneralSendMode, isMac: boolean): string {
  if (mode === 'enter') {
    return 'Enter 发送';
  }
  return isMac ? '⌘ + Enter 发送' : 'Ctrl + Enter 发送';
}
