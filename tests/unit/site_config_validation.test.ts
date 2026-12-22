import { describe, expect, it } from 'vitest';
import {
  isAllowedPolicyUrl,
  isAllowedSiteAssetUrl,
  parseSiteConfigPatch,
} from '@/lib/site_config/validation';

function expectConfigInvalid(run: () => unknown): void {
  try {
    run();
    throw new Error('expected SITE_CONFIG_INVALID');
  } catch (error) {
    expect(error).toMatchObject({ code: 'SITE_CONFIG_INVALID', status: 400 });
  }
}

describe('site configuration validation', () => {
  it('accepts valid public config updates and normalizes empty nullable fields', () => {
    expect(
      parseSiteConfigPatch({
        site_name: '  RagBase 个人知识库  ',
        logo_url: '/assets/site/logo-123.png',
        favicon_url: 'https://cdn.example.test/site/favicon.svg',
        icp_number: ' 粤ICP备12345678号-1 ',
        privacy_policy_url: '#/privacy',
        terms_url: 'https://example.test/terms',
        announcement: '  维护通知：今晚 23:00 升级  ',
      }),
    ).toEqual({
      site_name: 'RagBase 个人知识库',
      logo_url: '/assets/site/logo-123.png',
      favicon_url: 'https://cdn.example.test/site/favicon.svg',
      icp_number: '粤ICP备12345678号-1',
      privacy_policy_url: '#/privacy',
      terms_url: 'https://example.test/terms',
      announcement: '维护通知：今晚 23:00 升级',
    });

    expect(
      parseSiteConfigPatch({
        favicon_url: '',
        icp_number: '   ',
        privacy_policy_url: null,
        announcement: '',
      }),
    ).toEqual({
      favicon_url: null,
      icp_number: null,
      privacy_policy_url: null,
      announcement: null,
    });
  });

  it('rejects dangerous URL schemes and malformed internal paths', () => {
    for (const bad of [
      'javascript:alert(1)',
      'data:image/svg+xml,<svg/>',
      'file:///etc/passwd',
      'vbscript:msgbox(1)',
      'http://example.test/logo.png',
      '/assets/../secrets.txt',
      '/assets//logo.png',
      '/api/logo.png',
      'https://user:pass@example.test/logo.png',
    ]) {
      expect(isAllowedSiteAssetUrl(bad)).toBe(false);
      expectConfigInvalid(() => parseSiteConfigPatch({ logo_url: bad }));
    }
    expect(isAllowedSiteAssetUrl('https://cdn.example.test/site/logo.webp')).toBe(true);
    expect(isAllowedSiteAssetUrl('/assets/logo/default_logo.svg')).toBe(true);

    for (const bad of [
      'javascript:alert(1)',
      'http://example.test/privacy',
      '#/../admin',
      '#/a b',
    ]) {
      expect(isAllowedPolicyUrl(bad)).toBe(false);
      expectConfigInvalid(() => parseSiteConfigPatch({ privacy_policy_url: bad }));
    }
    expect(isAllowedPolicyUrl('#/privacy')).toBe(true);
    expect(isAllowedPolicyUrl('https://example.test/privacy')).toBe(true);
  });

  it('enforces field lengths, pure text constraints, unknown keys and non-empty patches', () => {
    expectConfigInvalid(() => parseSiteConfigPatch({ site_name: '   ' }));
    expectConfigInvalid(() => parseSiteConfigPatch({ site_name: 'a'.repeat(81) }));
    expect(parseSiteConfigPatch({ announcement: 'a'.repeat(500) }).announcement).toHaveLength(500);
    expectConfigInvalid(() => parseSiteConfigPatch({ announcement: 'a'.repeat(501) }));
    expectConfigInvalid(() => parseSiteConfigPatch({ announcement: 'bad\u0007text' }));
    expectConfigInvalid(() => parseSiteConfigPatch({ icp_number: 'x'.repeat(81) }));
    expectConfigInvalid(() => parseSiteConfigPatch({ unknown: 'value' }));
    expectConfigInvalid(() => parseSiteConfigPatch({}));
    expectConfigInvalid(() => parseSiteConfigPatch(null));
    expectConfigInvalid(() => parseSiteConfigPatch([]));
  });
});
