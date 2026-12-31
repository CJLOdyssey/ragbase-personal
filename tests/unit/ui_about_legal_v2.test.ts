import { describe, expect, it } from 'vitest';
import { buildAboutViewModel } from '@/lib/ui/about_page';
import {
  ICP_NUMBER,
  POLICY_EFFECTIVE_DATE,
  POLICY_VERSION,
  PRIVACY_POLICY,
  TERMS_OF_SERVICE,
} from '@/lib/legal/policy_content';
import { buildPublicLegalViewModel } from '@/lib/ui/public_legal';

describe('about page v2 view model', () => {
  it('uses runtime version, default links and hides empty ICP', () => {
    const model = buildAboutViewModel({
      rawConfig: {
        site_name: 'RagBase',
        logo_url: '/assets/logo/default_logo.svg',
        favicon_url: '/assets/logo/default_favicon.svg',
        icp_number: null,
        privacy_policy_url: null,
        terms_url: null,
        announcement: null,
      },
      version: '0.1.0',
    });
    expect(model.siteName).toBe('RagBase');
    expect(model.logoUrl).toBeNull();
    expect(model.version).toBe('0.1.0');
    expect(model.productRows[0]).toEqual({ label: '版本', value: '0.1.0', kind: 'version' });
    expect(model.productRows.map((row) => row.label)).toEqual(['版本', '产品定位', '部署与存储']);
    expect(model.abilityRows.map((row) => row.label)).toEqual([
      '导入格式',
      '检索方式',
      '对话模型',
      '隐私说明',
    ]);
    expect(model.legalLinks.map((link) => [link.label, link.href, link.external])).toEqual([
      ['隐私政策', '/privacy', false],
      ['用户协议', '/terms', false],
    ]);
    expect(model.support).toEqual({
      email: 'support@odopen.top',
      icpNumber: null,
      operator: 'RagBase（个人运营者）',
    });
    // Never fabricates a demo version or ICP value when real config has none.
    expect(JSON.stringify(model)).not.toContain('7.0.0');
    expect(JSON.stringify(model)).not.toContain(ICP_NUMBER);
  });

  it('reflects custom logo, ICP and safe external policy links from site config', () => {
    const model = buildAboutViewModel({
      rawConfig: {
        site_name: ' FastGPT ',
        logo_url: '/assets/site/logo-123.png',
        favicon_url: '/assets/site/favicon-123.png',
        icp_number: ' 粤ICP备00000000号-1 ',
        privacy_policy_url: 'https://example.test/privacy',
        terms_url: 'javascript:alert(1)',
      },
      version: '1.2.3',
    });
    expect(model.siteName).toBe('FastGPT');
    expect(model.logoUrl).toBe('/assets/site/logo-123.png');
    expect(model.legalLinks[0]).toMatchObject({
      label: '隐私政策',
      href: 'https://example.test/privacy',
      external: true,
    });
    expect(model.legalLinks[1]).toMatchObject({ href: '/terms', external: false });
    expect(model.support.icpNumber).toBe('粤ICP备00000000号-1');
    expect(model.support.operator).toBe('FastGPT（个人运营者）');
  });
});

describe('public legal page v2 view model', () => {
  const customConfig = {
    site_name: 'FastGPT',
    logo_url: '/assets/site/logo-123.png',
    favicon_url: '/assets/site/favicon-123.png',
    icp_number: '粤ICP备00000000号-1',
    privacy_policy_url: null,
    terms_url: null,
    announcement: null,
  };

  it('rebuilds privacy sections with configured site name and ICP, no stale brand', () => {
    const model = buildPublicLegalViewModel({
      kind: 'privacy',
      rawConfig: customConfig,
      loggedIn: false,
    });
    expect(model.title).toBe('隐私政策');
    expect(model.version).toBe(POLICY_VERSION);
    expect(model.effectiveDate).toBe(POLICY_EFFECTIVE_DATE);
    expect(model.operator).toBe('FastGPT（个人运营者）');
    expect(model.logoUrl).toBe('/assets/site/logo-123.png');
    expect(model.sections).toHaveLength(PRIVACY_POLICY.sections.length);
    expect(model.sections[0]!.id).toBe('sec-1');
    expect(model.sections.every((section, index) => section.id === `sec-${index + 1}`)).toBe(true);
    const text = JSON.stringify(model);
    expect(text).not.toContain('RagBase');
    expect(text).not.toContain(ICP_NUMBER);
    expect(text).toContain('粤ICP备00000000号-1');
    expect(model.footerLinks).toEqual([
      { label: '隐私政策', href: '/privacy', external: false, active: true },
      { label: '用户协议', href: '/terms', external: false, active: false },
    ]);
    expect(model.back).toMatchObject({
      loggedIn: false,
      href: '/login',
      label: '返回登录',
      brandAriaLabel: 'FastGPT 登录页',
    });
  });

  it('drops the 备案号 bullet when ICP is empty and returns logged-in users to /about', () => {
    const model = buildPublicLegalViewModel({
      kind: 'terms',
      rawConfig: { ...customConfig, site_name: 'RagBase', icp_number: null },
      loggedIn: true,
    });
    expect(model.title).toBe('用户协议');
    expect(model.sections).toHaveLength(TERMS_OF_SERVICE.sections.length);
    const bullets = model.sections.flatMap((section) => section.bullets);
    expect(bullets.some((bullet) => bullet.replace(/\s+/g, '').startsWith('备案号：'))).toBe(false);
    expect(model.icpNumber).toBeNull();
    expect(model.footerLinks.find((link) => link.label === '用户协议')?.active).toBe(true);
    expect(model.footerLinks.find((link) => link.label === '隐私政策')?.active).toBe(false);
    expect(model.back).toMatchObject({
      loggedIn: true,
      href: '/about',
      label: '返回关于',
      brandAriaLabel: 'RagBase 关于页',
    });
  });

  it('keeps safe external policy links in footer with active flag preserved', () => {
    const model = buildPublicLegalViewModel({
      kind: 'privacy',
      rawConfig: {
        ...customConfig,
        privacy_policy_url: 'https://example.test/privacy',
        terms_url: '#/terms',
      },
      loggedIn: false,
    });
    expect(model.footerLinks[0]).toMatchObject({
      href: 'https://example.test/privacy',
      external: true,
      active: true,
    });
    expect(model.footerLinks[1]).toMatchObject({ href: '/terms', external: false });
  });
});
