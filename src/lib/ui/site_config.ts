/**
 * Pure client-side helpers for site configuration administration and public
 * compliance links. The server remains authoritative for validation and
 * authorization; these helpers mirror the contract for clear inline feedback.
 */

export const SITE_CONFIG_LIMITS = {
  siteName: 80,
  icpNumber: 80,
  announcement: 500,
  url: 2048,
  logoBytes: 2 * 1024 * 1024,
} as const;

export const DEFAULT_SITE_LOGO_URL = '/assets/logo/default_logo.svg';
const DEFAULT_SITE_NAME = '个人知识库';

export interface SiteConfigView {
  site_name: string;
  logo_url: string;
  favicon_url: string | null;
  icp_number: string | null;
  privacy_policy_url: string | null;
  terms_url: string | null;
  announcement: string | null;
}

export interface SiteConfigDraft {
  site_name: string;
  logo_url: string;
  favicon_url: string;
  icp_number: string;
  privacy_policy_url: string;
  terms_url: string;
  announcement: string;
}

export type SiteConfigFieldErrors = Partial<Record<keyof SiteConfigDraft, string>>;

export interface PublicPolicyLink {
  label: string;
  href: string;
  external: boolean;
}

export interface PublicFooterModel {
  siteName: string;
  icpNumber: string | null;
  privacyHref: string;
  termsHref: string;
  privacyExternal: boolean;
  termsExternal: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function isHttpsUrl(value: string): boolean {
  if (value.length > SITE_CONFIG_LIMITS.url || /\s/.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.length > 0 && !url.username && !url.password;
  } catch {
    return false;
  }
}

/** Validates a logo/favicon value as a safe `/assets/` path or HTTPS URL. */
export function isAllowedSiteAssetUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > SITE_CONFIG_LIMITS.url) {
    return false;
  }
  if (trimmed.startsWith('/assets/')) {
    return (
      /^\/assets\/[A-Za-z0-9_./-]+$/.test(trimmed) &&
      !trimmed.split('/').includes('..') &&
      !trimmed.includes('//')
    );
  }
  return isHttpsUrl(trimmed);
}

/** Validates a policy/terms value as a safe internal `#/` route or HTTPS URL. */
export function isAllowedPolicyUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > SITE_CONFIG_LIMITS.url) {
    return false;
  }
  if (trimmed.startsWith('#/')) {
    return /^#\/[A-Za-z0-9_/-]+$/.test(trimmed) && !trimmed.includes('..');
  }
  return isHttpsUrl(trimmed);
}

/** Defensively parses a site configuration DTO for display. */
export function parseSiteConfigView(raw: unknown): SiteConfigView {
  if (!isObject(raw)) {
    return {
      site_name: DEFAULT_SITE_NAME,
      logo_url: DEFAULT_SITE_LOGO_URL,
      favicon_url: null,
      icp_number: null,
      privacy_policy_url: null,
      terms_url: null,
      announcement: null,
    };
  }
  const siteName =
    typeof raw.site_name === 'string' && raw.site_name.trim()
      ? raw.site_name.trim()
      : DEFAULT_SITE_NAME;
  const logoUrl =
    typeof raw.logo_url === 'string' && raw.logo_url.trim()
      ? raw.logo_url.trim()
      : DEFAULT_SITE_LOGO_URL;
  return {
    site_name: siteName,
    logo_url: logoUrl,
    favicon_url: nullableString(raw.favicon_url),
    icp_number: nullableString(raw.icp_number),
    privacy_policy_url: nullableString(raw.privacy_policy_url),
    terms_url: nullableString(raw.terms_url),
    announcement: nullableString(raw.announcement),
  };
}

/** Converts persisted nullable values into controlled form strings. */
export function toSiteConfigDraft(config: SiteConfigView): SiteConfigDraft {
  return {
    site_name: config.site_name,
    logo_url: config.logo_url,
    favicon_url: config.favicon_url ?? '',
    icp_number: config.icp_number ?? '',
    privacy_policy_url: config.privacy_policy_url ?? '',
    terms_url: config.terms_url ?? '',
    announcement: config.announcement ?? '',
  };
}

function hasDisallowedControlCharacters(value: string): boolean {
  return /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value);
}

/** Mirrors server-side validation to render field-specific inline feedback. */
export function validateSiteConfigDraft(draft: SiteConfigDraft): SiteConfigFieldErrors {
  const errors: SiteConfigFieldErrors = {};
  const siteName = draft.site_name.trim();
  if (!siteName) {
    errors.site_name = '站点名称不能为空';
  } else if (Array.from(siteName).length > SITE_CONFIG_LIMITS.siteName) {
    errors.site_name = `站点名称不能超过 ${SITE_CONFIG_LIMITS.siteName} 个字符`;
  }
  if (!isAllowedSiteAssetUrl(draft.logo_url)) {
    errors.logo_url = 'Logo 地址必须为站内 /assets/ 路径或 HTTPS 地址';
  }
  const favicon = draft.favicon_url.trim();
  if (favicon && !isAllowedSiteAssetUrl(favicon)) {
    errors.favicon_url = 'Favicon 地址必须为站内 /assets/ 路径或 HTTPS 地址';
  }
  const icp = draft.icp_number.trim();
  if (
    icp &&
    (Array.from(icp).length > SITE_CONFIG_LIMITS.icpNumber || hasDisallowedControlCharacters(icp))
  ) {
    errors.icp_number = `备案号不能超过 ${SITE_CONFIG_LIMITS.icpNumber} 个字符且不能包含控制字符`;
  }
  const privacy = draft.privacy_policy_url.trim();
  if (privacy && !isAllowedPolicyUrl(privacy)) {
    errors.privacy_policy_url = '协议地址必须为站内 #/ 路径或 HTTPS 地址';
  }
  const terms = draft.terms_url.trim();
  if (terms && !isAllowedPolicyUrl(terms)) {
    errors.terms_url = '协议地址必须为站内 #/ 路径或 HTTPS 地址';
  }
  const announcement = draft.announcement.trim();
  if (
    announcement &&
    (Array.from(announcement).length > SITE_CONFIG_LIMITS.announcement ||
      hasDisallowedControlCharacters(announcement))
  ) {
    errors.announcement = `公告必须为不超过 ${SITE_CONFIG_LIMITS.announcement} 个字符的纯文本`;
  }
  return errors;
}

function nullableValue(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Builds a strict partial PATCH containing only changed fields. */
export function buildSiteConfigPatch(
  saved: SiteConfigView,
  draft: SiteConfigDraft,
): Partial<SiteConfigView> {
  const patch: Partial<SiteConfigView> = {};
  const next: SiteConfigView = {
    site_name: draft.site_name.trim(),
    logo_url: draft.logo_url.trim(),
    favicon_url: nullableValue(draft.favicon_url),
    icp_number: nullableValue(draft.icp_number),
    privacy_policy_url: nullableValue(draft.privacy_policy_url),
    terms_url: nullableValue(draft.terms_url),
    announcement: nullableValue(draft.announcement),
  };
  (Object.keys(next) as Array<keyof SiteConfigView>).forEach((key) => {
    if (next[key] !== saved[key]) {
      (patch as Record<string, unknown>)[key] = next[key];
    }
  });
  return patch;
}

/** Returns whether a draft contains unsaved changes compared with the saved DTO. */
export function countDirtySiteConfig(saved: SiteConfigView, draft: SiteConfigDraft): number {
  return Object.keys(buildSiteConfigPatch(saved, draft)).length;
}

/**
 * Resolves configured policy links (internal hash route or HTTPS) to a safe
 * navigable href, falling back to the built-in public page when unset/invalid.
 */
export function resolvePublicPolicyHref(
  configured: string | null | undefined,
  fallback: '/privacy' | '/terms',
): string {
  const value = configured?.trim() ?? '';
  if (!value) {
    return fallback;
  }
  if (isAllowedPolicyUrl(value)) {
    return value.startsWith('#/') ? value.slice(1) : value;
  }
  return fallback;
}

/** Builds privacy/terms links from site configuration without unsafe schemes. */
export function buildPublicPolicyLinks(
  config: Pick<SiteConfigView, 'privacy_policy_url' | 'terms_url'>,
): PublicPolicyLink[] {
  const privacyHref = resolvePublicPolicyHref(config.privacy_policy_url, '/privacy');
  const termsHref = resolvePublicPolicyHref(config.terms_url, '/terms');
  return [
    { label: '隐私政策', href: privacyHref, external: privacyHref.startsWith('https://') },
    { label: '用户协议', href: termsHref, external: termsHref.startsWith('https://') },
  ];
}

/** Builds the public footer view model from site configuration. */
export function buildPublicFooterModel(
  config: Pick<SiteConfigView, 'site_name' | 'icp_number' | 'privacy_policy_url' | 'terms_url'>,
): PublicFooterModel {
  const privacyHref = resolvePublicPolicyHref(config.privacy_policy_url, '/privacy');
  const termsHref = resolvePublicPolicyHref(config.terms_url, '/terms');
  return {
    siteName: config.site_name.trim() || DEFAULT_SITE_NAME,
    icpNumber: config.icp_number?.trim() || null,
    privacyHref,
    termsHref,
    privacyExternal: privacyHref.startsWith('https://'),
    termsExternal: termsHref.startsWith('https://'),
  };
}
