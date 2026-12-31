import 'server-only';
import { eq } from 'drizzle-orm';
import { getDb } from '@/lib/db/client';
import { userSettings } from '@/lib/db/schema';
import { AppError } from '@/lib/errors/app_error';
import { getLogger } from '@/lib/logger';
import { isSettingsTimezone } from '@/lib/settings/timezones';
import { z } from 'zod';

export const GENERAL_SETTINGS_DEFAULTS = {
  theme: 'light',
  font_size: 14,
  send_mode: 'enter',
  accent: 'blue',
  reduce_motion: false,
  language: 'zh-CN',
  timezone: 'Asia/Shanghai',
} as const;

export type GeneralTheme = 'light' | 'dark' | 'system';
export type GeneralSendMode = 'enter' | 'ctrl_enter';
export type GeneralAccent = 'indigo' | 'blue' | 'teal' | 'violet' | 'rose';
export type GeneralLanguage = 'zh-CN' | 'zh-TW' | 'en-US';

export interface GeneralSettingsDto {
  theme: GeneralTheme;
  font_size: number;
  send_mode: GeneralSendMode;
  accent: GeneralAccent;
  reduce_motion: boolean;
  language: GeneralLanguage;
  timezone: string;
}

export type UpdateGeneralSettingsInput = Partial<GeneralSettingsDto>;

const themeSchema = z.enum(['light', 'dark', 'system']);
const sendModeSchema = z.enum(['enter', 'ctrl_enter']);
const accentSchema = z.enum(['indigo', 'blue', 'teal', 'violet', 'rose']);
const languageSchema = z.enum(['zh-CN', 'zh-TW', 'en-US']);
const timezoneSchema = z.string().max(64).refine(isSettingsTimezone, { message: '不支持的时区' });
const fontSizeSchema = z.number().int().min(12).max(20);

interface ValidationIssue {
  field: string;
  message: string;
}

function validationError(issues: ValidationIssue[]): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message: '请求参数校验失败',
    status: 400,
    details: { issues },
  });
}

function parseField<T>(
  field: string,
  value: unknown,
  schema: z.ZodType<T>,
  issues: ValidationIssue[],
): T | undefined {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    issues.push({
      field,
      message: parsed.error.issues[0]?.message ?? '字段值不合法',
    });
    return undefined;
  }
  return parsed.data;
}

/** Parses a strict partial general-settings update; it never performs partial writes. */
export function parseUpdateGeneralSettingsBody(raw: unknown): UpdateGeneralSettingsInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw validationError([{ field: '', message: '请求体必须为对象' }]);
  }
  const value = raw as Record<string, unknown>;
  const allowed = [
    'theme',
    'font_size',
    'send_mode',
    'accent',
    'reduce_motion',
    'language',
    'timezone',
  ];
  const unknownKeys = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknownKeys.length > 0) {
    throw validationError(unknownKeys.map((field) => ({ field, message: '不允许的字段' })));
  }
  if (Object.keys(value).length === 0) {
    throw validationError([{ field: '', message: '至少需要提供一个可更新字段' }]);
  }
  const issues: ValidationIssue[] = [];
  const result: UpdateGeneralSettingsInput = {};
  if ('theme' in value) {
    const parsed = parseField('theme', value.theme, themeSchema, issues);
    if (parsed !== undefined) {
      result.theme = parsed;
    }
  }
  if ('font_size' in value) {
    const parsed = parseField('font_size', value.font_size, fontSizeSchema, issues);
    if (parsed !== undefined) {
      result.font_size = parsed;
    }
  }
  if ('send_mode' in value) {
    const parsed = parseField('send_mode', value.send_mode, sendModeSchema, issues);
    if (parsed !== undefined) {
      result.send_mode = parsed;
    }
  }
  if ('accent' in value) {
    const parsed = parseField('accent', value.accent, accentSchema, issues);
    if (parsed !== undefined) {
      result.accent = parsed;
    }
  }
  if ('reduce_motion' in value) {
    const parsed = parseField('reduce_motion', value.reduce_motion, z.boolean(), issues);
    if (parsed !== undefined) {
      result.reduce_motion = parsed;
    }
  }
  if ('language' in value) {
    const parsed = parseField('language', value.language, languageSchema, issues);
    if (parsed !== undefined) {
      result.language = parsed;
    }
  }
  if ('timezone' in value) {
    const parsed = parseField('timezone', value.timezone, timezoneSchema, issues);
    if (parsed !== undefined) {
      result.timezone = parsed;
    }
  }
  if (issues.length > 0) {
    throw validationError(issues);
  }
  return result;
}

function toGeneralSettingsDto(row: typeof userSettings.$inferSelect): GeneralSettingsDto {
  return {
    theme: row.theme as GeneralTheme,
    font_size: row.fontSize,
    send_mode: row.sendMode as GeneralSendMode,
    accent: row.accent as GeneralAccent,
    reduce_motion: row.reduceMotion,
    language: row.language as GeneralLanguage,
    timezone: row.timezone,
  };
}

async function ensureUserSettings(userId: string): Promise<typeof userSettings.$inferSelect> {
  const db = getDb();
  await db
    .insert(userSettings)
    .values({ userId, ...GENERAL_SETTINGS_DEFAULTS })
    .onConflictDoNothing();
  const [row] = await db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .limit(1);
  if (!row) {
    throw new Error('General settings missing after initialization');
  }
  return row;
}

export async function getGeneralSettings(userId: string): Promise<GeneralSettingsDto> {
  return toGeneralSettingsDto(await ensureUserSettings(userId));
}

export async function updateGeneralSettings(
  userId: string,
  input: UpdateGeneralSettingsInput,
): Promise<GeneralSettingsDto> {
  const row = await getDb().transaction(async (tx) => {
    await tx
      .insert(userSettings)
      .values({ userId, ...GENERAL_SETTINGS_DEFAULTS })
      .onConflictDoNothing();
    const [updated] = await tx
      .update(userSettings)
      .set({
        ...(input.theme !== undefined ? { theme: input.theme } : {}),
        ...(input.font_size !== undefined ? { fontSize: input.font_size } : {}),
        ...(input.send_mode !== undefined ? { sendMode: input.send_mode } : {}),
        ...(input.accent !== undefined ? { accent: input.accent } : {}),
        ...(input.reduce_motion !== undefined ? { reduceMotion: input.reduce_motion } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
        updatedAt: new Date(),
      })
      .where(eq(userSettings.userId, userId))
      .returning();
    if (!updated) {
      throw new Error('General settings update returned no row');
    }
    return updated;
  });
  getLogger().info({
    event: 'settings.general_updated',
    msg: 'general settings updated',
    fields: Object.keys(input).sort(),
  });
  return toGeneralSettingsDto(row);
}
