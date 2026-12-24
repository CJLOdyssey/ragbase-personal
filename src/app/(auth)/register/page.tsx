import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionLookup } from '@/lib/auth/session';
import { resolvePolicyHref } from '@/lib/ui/auth_form';
import { safeNextPath } from '@/lib/ui/routes';
import { buildPublicPageMetadata, getPublicSiteConfigSafe } from '@/lib/site_config/public_page';
import { RegisterForm } from './register_form';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const config = await getPublicSiteConfigSafe();
  return buildPublicPageMetadata(config, '注册账号');
}

const DEFAULT_LOGO_URL = '/assets/logo/default_logo.svg';

interface RegisterPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function RegisterPage({ searchParams }: RegisterPageProps) {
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

  return (
    <RegisterForm
      siteName={siteConfig.site_name}
      customLogoUrl={logoUrl === DEFAULT_LOGO_URL ? null : logoUrl}
      privacyHref={resolvePolicyHref(siteConfig.privacy_policy_url, '/privacy')}
      termsHref={resolvePolicyHref(siteConfig.terms_url, '/terms')}
      nextPath={nextPath}
      initialEmail={first(query.email)?.trim().toLowerCase().slice(0, 320) ?? ''}
    />
  );
}
