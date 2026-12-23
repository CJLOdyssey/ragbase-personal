import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionLookup } from '@/lib/auth/session';
import { resolvePolicyHref } from '@/lib/ui/auth_form';
import { safeNextPath } from '@/lib/ui/routes';
import { PublicFooter } from '@/components/ui/public_footer';
import { buildPublicPageMetadata, getPublicSiteConfigSafe } from '@/lib/site_config/public_page';
import { LoginForm } from './login_form';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const config = await getPublicSiteConfigSafe();
  return buildPublicPageMetadata(config, '登录');
}

interface LoginPageProps {
  searchParams: Promise<{ next?: string | string[] }>;
}

const DEFAULT_LOGO_URL = '/assets/logo/default_logo.svg';

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const query = await searchParams;
  const rawNext = Array.isArray(query.next) ? query.next[0] : query.next;
  const nextPath = safeNextPath(rawNext ?? null);

  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (lookup.user) {
    redirect(nextPath);
  }

  const siteConfig = await getPublicSiteConfigSafe();
  const siteName = siteConfig.site_name;
  const logoUrl = siteConfig.logo_url || DEFAULT_LOGO_URL;
  const announcement = siteConfig.announcement;
  const privacyHref = resolvePolicyHref(siteConfig.privacy_policy_url, '/privacy');
  const termsHref = resolvePolicyHref(siteConfig.terms_url, '/terms');

  return (
    <main className="auth-page">
      <LoginForm
        siteName={siteName}
        logoUrl={logoUrl}
        announcement={announcement}
        privacyHref={privacyHref}
        termsHref={termsHref}
        nextPath={nextPath}
      />
      <PublicFooter config={siteConfig} className="auth-public-footer" />
    </main>
  );
}
