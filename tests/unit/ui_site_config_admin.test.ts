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

  it('builds footer and about links from real configuration only', () => {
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

describe('site configuration admin draft validation and patch', () => {
  it('validates each field with the same boundaries as the server contract', () => {
    expect(validateSiteConfigDraft(toSiteConfigDraft(SAVED))).toEqual({});
    const errors = validateSiteConfigDraft({
      site_name: 'a'.repeat(SITE_CONFIG_LIMITS.siteName + 1),
      logo_url: 'javascript:alert(1)',
      favicon_url: 'data:image/svg+xml,<svg/>',
      icp_number: 'x'.repeat(SITE_CONFIG_LIMITS.icpNumber + 1),
      privacy_policy_url: 'http://example.test/privacy',
      terms_url: '#/../admin',
      announcement: 'a'.repeat(SITE_CONFIG_LIMITS.announcement + 1),
    });
    expect(Object.keys(errors).sort()).toEqual([
      'announcement',
      'favicon_url',
      'icp_number',
      'logo_url',
      'privacy_policy_url',
      'site_name',
      'terms_url',
    ]);
    expect(validateSiteConfigDraft({ ...toSiteConfigDraft(SAVED), site_name: '   ' })).toEqual({
      site_name: '站点名称不能为空',
    });
    expect(
      validateSiteConfigDraft({
        ...toSiteConfigDraft(SAVED),
        announcement: 'bad\u0007text',
      }),
    ).toEqual({ announcement: '公告必须为不超过 500 个字符的纯文本' });
  });

  it('sends only changed fields and normalizes empty nullable inputs to null', () => {
    const draft = {
      ...toSiteConfigDraft(SAVED),
      site_name: '  RagBase  ',
      favicon_url: ' /assets/logo/default_favicon.svg ',
      icp_number: ' 粤ICP备00000000号-1 ',
      announcement: '维护通知',
    };
    expect(countDirtySiteConfig(SAVED, draft)).toBe(4);
    expect(buildSiteConfigPatch(SAVED, draft)).toEqual({
      site_name: 'RagBase',
      favicon_url: '/assets/logo/default_favicon.svg',
      icp_number: '粤ICP备00000000号-1',
      announcement: '维护通知',
    });
    const filled: SiteConfigView = {
      ...SAVED,
      favicon_url: '/assets/logo/default_favicon.svg',
      icp_number: '粤ICP备00000000号-1',
      announcement: '维护通知',
    };
    expect(
      buildSiteConfigPatch(filled, {
        ...toSiteConfigDraft(filled),
        favicon_url: '  ',
        icp_number: '',
        announcement: '',
      }),
    ).toEqual({ favicon_url: null, icp_number: null, announcement: null });
    expect(countDirtySiteConfig(SAVED, toSiteConfigDraft(SAVED))).toBe(0);
  });
});
