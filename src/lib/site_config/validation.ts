import { z } from 'zod';
import { AppError } from '@/lib/errors/app_error';

/** Public site configuration returned by `/api/v1/site-config`. */
export interface SiteConfigDto {
  site_name: string;
  logo_url: string;
  favicon_url: string | null;
  icp_number: string | null;
  privacy_policy_url: string | null;
  terms_url: string | null;
  announcement: string | null;
}

export type SiteConfigPatch = Partial<SiteConfigDto>;

const MAX_SITE_NAME_LENGTH = 80;
const MAX_ICP_LENGTH = 80;
const MAX_ANNOUNCEMENT_LENGTH = 500;
const MAX_URL_LENGTH = 2048;

const DANGEROUS_SCHEME_PATTERN = /^\s*(?:javascript|data|file|vbscript):/i;

function hasDisallowedControlCharacters(value: string): boolean {
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

function isSafeInternalAssetPath(value: string): boolean {
  if (!/^\/assets\/[A-Za-z0-9_./-]+$/.test(value)) {
    return false;
  }
  return !value.split('/').includes('..') && !value.includes('//');
}

function isHttpsUrl(value: string): boolean {
  if (value.length > MAX_URL_LENGTH || /\s/.test(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname.length > 0 &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

/** Validates a logo/favicon URL: safe `/assets/...` path or HTTPS URL only. */
export function isAllowedSiteAssetUrl(value: string): boolean {
  if (DANGEROUS_SCHEME_PATTERN.test(value) || hasDisallowedControlCharacters(value)) {
    return false;
  }
  if (value.startsWith('/assets/')) {
    return isSafeInternalAssetPath(value);
  }
  return isHttpsUrl(value);
}

/** Validates a policy/terms URL: safe internal hash route or HTTPS URL only. */
export function isAllowedPolicyUrl(value: string): boolean {
  if (DANGEROUS_SCHEME_PATTERN.test(value) || hasDisallowedControlCharacters(value)) {
    return false;
  }
  if (value.startsWith('#/')) {
    return /^#\/[A-Za-z0-9_/-]+$/.test(value) && !value.includes('..');
  }
  return isHttpsUrl(value);
}

const trimString = z.string().trim();

const siteNameSchema = trimString
  .min(1, '站点名称不能为空')
  .max(MAX_SITE_NAME_LENGTH, '站点名称不能超过 80 个字符');

const logoUrlSchema = trimString
  .min(1, 'Logo 地址不能为空')
  .max(MAX_URL_LENGTH, 'Logo 地址过长')
  .refine(isAllowedSiteAssetUrl, 'Logo 地址必须为站内 /assets/ 路径或 HTTPS 地址');

const nullableAssetUrlSchema = z
  .union([z.string(), z.null()])
  .transform((value) => {
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  .refine(
    (value) => value === null || (value.length <= MAX_URL_LENGTH && isAllowedSiteAssetUrl(value)),
    {
      message: 'Favicon 地址必须为站内 /assets/ 路径或 HTTPS 地址',
    },
  );

const nullablePolicyUrlSchema = z
  .union([z.string(), z.null()])
  .transform((value) => {
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  .refine((value) => value === null || isAllowedPolicyUrl(value), {
    message: '协议地址必须为站内 #/ 路径或 HTTPS 地址',
  });

const nullableIcpSchema = z
  .union([z.string(), z.null()])
  .transform((value) => {
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  .refine(
    (value) =>
      value === null || (value.length <= MAX_ICP_LENGTH && !hasDisallowedControlCharacters(value)),
    {
      message: '备案号不能超过 80 个字符且不能包含控制字符',
    },
  );

const nullableAnnouncementSchema = z
  .union([z.string(), z.null()])
  .transform((value) => {
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  })
  .refine(
    (value) =>
      value === null ||
      (Array.from(value).length <= MAX_ANNOUNCEMENT_LENGTH &&
        !hasDisallowedControlCharacters(value)),
    { message: '公告必须为不超过 500 个字符的纯文本' },
  );

const siteConfigPatchSchema = z
  .object({
    site_name: siteNameSchema.optional(),
    logo_url: logoUrlSchema.optional(),
    favicon_url: nullableAssetUrlSchema.optional(),
    icp_number: nullableIcpSchema.optional(),
    privacy_policy_url: nullablePolicyUrlSchema.optional(),
    terms_url: nullablePolicyUrlSchema.optional(),
    announcement: nullableAnnouncementSchema.optional(),
  })
  .strict();

function siteConfigError(issues: { field: string; message: string }[]): AppError {
  return new AppError({
    code: 'SITE_CONFIG_INVALID',
    message: '站点配置不合法，请检查填写内容',
    status: 400,
    details: { issues },
  });
}

/**
 * Validates and normalizes a partial site configuration PATCH body.
 *
 * Unknown fields, dangerous URL schemes and overlong text are rejected with the
 * stable `SITE_CONFIG_INVALID` error without echoing raw input values.
 */
export function parseSiteConfigPatch(raw: unknown): SiteConfigPatch {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw siteConfigError([{ field: '', message: '请求体必须为对象' }]);
  }
  const result = siteConfigPatchSchema.safeParse(raw);
  if (!result.success) {
    throw siteConfigError(
      result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  const patch = result.data;
  if (Object.keys(patch).length === 0) {
    throw siteConfigError([{ field: '', message: '至少需要提供一个待更新字段' }]);
  }
  return patch;
}
