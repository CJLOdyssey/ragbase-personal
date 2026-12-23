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

export interface AboutComplianceLink {
  label: string;
  href: string;
}

export interface AboutRow {
  label: string;
  value: string;
  links?: readonly AboutComplianceLink[];
}

export interface AboutSiteConfig {
  site_name: string;
  icp_number: string | null;
  privacy_policy_url: string | null;
  terms_url: string | null;
}

function safeHttpsUrl(value: string | null): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!/^https:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' ? trimmed : null;
  } catch {
    return null;
  }
}

/** Builds truthful about-page rows using runtime version and public site compliance config. */
export function buildAboutRows(config: AboutSiteConfig, version: string): AboutRow[] {
  const rows: AboutRow[] = [
    { label: '版本', value: `v${version} · 会话闭环与多库检索` },
    { label: '定位', value: '企业级知识库与智能问答 · 多文件可交互应用' },
    {
      label: '数据存储',
      value: '服务端数据存储（PostgreSQL 数据库 + 对象存储 API），API Key 通过加密保存',
    },
    { label: '导入格式', value: 'PDF / DOCX / PPTX / XLSX / TXT / MD / CSV / JSON / HTML / 图片' },
    {
      label: '搜索方式',
      value: '全文 / 向量 / 混合检索，暂不含重排模型；多知识库按各库配置联合检索',
    },
    { label: '对话模型', value: 'OpenAI 兼容接口（流式），可按知识库指定文本理解模型' },
    {
      label: '隐私说明',
      value:
        '图片资料与图片附件默认仅存档；仅在为会话配置视觉模型时才会发送给模型；OCR 未联网加载识别引擎（当前未启用）',
    },
  ];
  const icp = config.icp_number?.trim();
  if (icp) {
    rows.push({ label: '备案信息', value: icp });
  }
  const links: AboutComplianceLink[] = [];
  const privacy = safeHttpsUrl(config.privacy_policy_url);
  if (privacy) links.push({ label: '隐私政策', href: privacy });
  const terms = safeHttpsUrl(config.terms_url);
  if (terms) links.push({ label: '用户协议', href: terms });
  if (links.length > 0) {
    rows.push({ label: '协议与政策', value: '', links });
  }
  return rows;
}

export function aboutHeading(siteName: string): string {
  const name = siteName.trim() || 'RagBase';
  return `关于 ${name}`;
}
