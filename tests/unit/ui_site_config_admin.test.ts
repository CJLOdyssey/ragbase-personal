import { describe, expect, it } from 'vitest';
import {
  buildPublicFooterModel,
  buildPublicPolicyLinks,
  buildSiteConfigPatch,
  countDirtySiteConfig,
  isAllowedPolicyUrl,
  isAllowedSiteAssetUrl,
  parseSiteConfigView,
  resolvePublicPolicyHref,
  SITE_CONFIG_LIMITS,
  toSiteConfigDraft,
  validateSiteAssetFile,
  validateSiteConfigDraft,
  type SiteConfigView,
} from '@/lib/ui/site_config';

const SAVED: SiteConfigView = {
  site_name: '个人知识库',
  logo_url: '/assets/logo/default_logo.svg',
  favicon_url: null,
  icp_number: null,
  privacy_policy_url: null,
  terms_url: null,
  announcement: null,
};

describe('site configuration parsing and safe public links', () => {
  it('falls back safely for missing or malformed DTO fields', () => {
    expect(parseSiteConfigView(null)).toEqual(SAVED);
    expect(
      parseSiteConfigView({
        site_name: '  ',
        logo_url: '',
        favicon_url: 42,
        icp_number: '',
        privacy_policy_url: null,
        terms_url: undefined,
        announcement: '  公告  ',
      }),
    ).toEqual({ ...SAVED, announcement: '公告' });
  });

  it('accepts only safe asset and policy inputs and resolves fallbacks', () => {
    expect(isAllowedSiteAssetUrl('/assets/site/logo-a1b2.svg')).toBe(true);
    expect(isAllowedSiteAssetUrl('https://cdn.example.test/logo.png')).toBe(true);
    expect(isAllowedSiteAssetUrl('/assets/site/../secret.svg')).toBe(false);
    expect(isAllowedSiteAssetUrl('http://cdn.example.test/logo.png')).toBe(false);
    expect(isAllowedSiteAssetUrl('javascript:alert(1)')).toBe(false);

    expect(isAllowedPolicyUrl('#/privacy')).toBe(true);
    expect(isAllowedPolicyUrl('https://example.test/terms')).toBe(true);
    expect(isAllowedPolicyUrl('#/../admin')).toBe(false);
    expect(isAllowedPolicyUrl('data:text/html,hi')).toBe(false);
    expect(isAllowedPolicyUrl('https://user:pass@example.test/terms')).toBe(false);

    expect(resolvePublicPolicyHref('#/privacy', '/privacy')).toBe('/privacy');
    expect(resolvePublicPolicyHref('https://example.test/terms', '/terms')).toBe(
      'https://example.test/terms',
    );
    expect(resolvePublicPolicyHref('javascript:alert(1)', '/terms')).toBe('/terms');
    expect(resolvePublicPolicyHref(null, '/privacy')).toBe('/privacy');
  });

  it('builds footer and policy links from real configuration only', () => {
    expect(buildPublicPolicyLinks(SAVED)).toEqual([
      { label: '隐私政策', href: '/privacy', external: false },
      { label: '用户协议', href: '/terms', external: false },
    ]);
    expect(
      buildPublicPolicyLinks({
        privacy_policy_url: 'https://example.test/privacy',
        terms_url: 'javascript:alert(1)',
      }),
    ).toEqual([
      { label: '隐私政策', href: 'https://example.test/privacy', external: true },
      { label: '用户协议', href: '/terms', external: false },
    ]);
    expect(
      buildPublicFooterModel({
        site_name: '  ',
        icp_number: ' 粤ICP备00000000号-1 ',
        privacy_policy_url: '#/privacy',
        terms_url: 'https://example.test/terms',
      }),
    ).toEqual({
      siteName: '个人知识库',
      icpNumber: '粤ICP备00000000号-1',
      privacyHref: '/privacy',
      termsHref: 'https://example.test/terms',
      privacyExternal: false,
      termsExternal: true,
    });
  });
});

describe('site configuration admin v2 draft validation and patch', () => {
  it('validates only site name and ICP fields per v2 scope', () => {
    expect(validateSiteConfigDraft(toSiteConfigDraft(SAVED))).toEqual({});
    const errors = validateSiteConfigDraft({
      site_name: 'a'.repeat(SITE_CONFIG_LIMITS.siteName + 1),
      icp_number: 'x'.repeat(SITE_CONFIG_LIMITS.icpNumber + 1),
    });
    expect(Object.keys(errors).sort()).toEqual(['icp_number', 'site_name']);
    expect(validateSiteConfigDraft({ ...toSiteConfigDraft(SAVED), site_name: '   ' })).toEqual({
      site_name: '站点名称不能为空',
    });
    expect(
      validateSiteConfigDraft({
        ...toSiteConfigDraft(SAVED),
        icp_number: 'bad\u0007text',
      }),
    ).toEqual({ icp_number: '备案号不能超过 80 个字符且不能包含控制字符' });
  });

  it('sends only changed v2 fields and normalizes empty nullable inputs to null', () => {
    const draft = {
      ...toSiteConfigDraft(SAVED),
      site_name: '  RagBase  ',
      icp_number: ' 粤ICP备00000000号-1 ',
    };
    expect(countDirtySiteConfig(SAVED, draft)).toBe(2);
    expect(buildSiteConfigPatch(SAVED, draft)).toEqual({
      site_name: 'RagBase',
      icp_number: '粤ICP备00000000号-1',
    });
    const filled: SiteConfigView = {
      ...SAVED,
      icp_number: '粤ICP备00000000号-1',
    };
    expect(
      buildSiteConfigPatch(filled, {
        ...toSiteConfigDraft(filled),
        icp_number: '',
      }),
    ).toEqual({ icp_number: null });
    expect(countDirtySiteConfig(SAVED, toSiteConfigDraft(SAVED))).toBe(0);
  });

  it('preflights Logo and Favicon upload type, empty and 2MB limits', () => {
    expect(
      validateSiteAssetFile({ name: 'logo.png', size: 1024, type: 'image/png' }, 'logo'),
    ).toBeNull();
    expect(
      validateSiteAssetFile({ name: 'favicon.svg', size: 512, type: 'image/svg+xml' }, 'favicon'),
    ).toBeNull();
    expect(validateSiteAssetFile({ name: 'logo.png', size: 0, type: 'image/png' }, 'logo')).toBe(
      'Logo 文件为空，请重新选择',
    );
    expect(
      validateSiteAssetFile(
        { name: 'favicon.png', size: 2 * 1024 * 1024 + 1, type: 'image/png' },
        'favicon',
      ),
    ).toBe('浏览器图标文件不能超过 2MB，请压缩后重试');
    expect(validateSiteAssetFile({ name: 'logo.gif', size: 1024, type: 'image/gif' }, 'logo')).toBe(
      'Logo 仅支持 PNG、JPG、WebP 或 SVG',
    );
    expect(
      validateSiteAssetFile({ name: 'favicon.txt', size: 10, type: 'text/plain' }, 'favicon'),
    ).toBe('浏览器图标仅支持 PNG、JPG、WebP 或 SVG');
    expect(
      validateSiteAssetFile({ name: 'favicon.svg', size: 100, type: 'text/plain' }, 'favicon'),
    ).toBe('浏览器图标仅支持 PNG、JPG、WebP 或 SVG');
  });
});
