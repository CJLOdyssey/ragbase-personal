import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionLookup } from '@/lib/auth/session';
import { resolvePolicyHref } from '@/lib/ui/auth_form';
import { safeNextPath } from '@/lib/ui/routes';
import { buildPublicPageMetadata, getPublicSiteConfigSafe } from '@/lib/site_config/public_page';
import { LoginForm } from './login_form';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const config = await getPublicSiteConfigSafe();
  return buildPublicPageMetadata(config, '登录');
}

const DEFAULT_LOGO_URL = '/assets/logo/default_logo.svg';

interface LoginPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const query = await searchParams;
  const nextPath = safeNextPath(first(query.next) ?? null);
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (lookup.user) {
    redirect(nextPath);
  }

  const siteConfig = await getPublicSiteConfigSafe();
  const logoUrl = siteConfig.logo_url || DEFAULT_LOGO_URL;
  const resetParam = first(query.reset);
  const statusMessage =
    resetParam === 'settings'
      ? '登录密码已修改，请使用新密码重新登录'
      : resetParam === '1'
        ? '密码已重置，请使用新密码登录'
        : first(query.logout) === '1'
          ? '已安全退出登录'
          : first(query.deleted) === '1'
            ? '账号已注销，所有登录会话已失效'
            : null;

  return (
    <LoginForm
      siteName={siteConfig.site_name}
      customLogoUrl={logoUrl === DEFAULT_LOGO_URL ? null : logoUrl}
      privacyHref={resolvePolicyHref(siteConfig.privacy_policy_url, '/privacy')}
      termsHref={resolvePolicyHref(siteConfig.terms_url, '/terms')}
      nextPath={nextPath}
      initialEmail={first(query.email)?.trim().toLowerCase().slice(0, 320) ?? ''}
      statusMessage={statusMessage}
    />
  );
}
