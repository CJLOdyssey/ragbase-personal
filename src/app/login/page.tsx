import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getSessionLookup } from '@/lib/auth/session';
import { resolvePolicyHref } from '@/lib/ui/auth_form';
import { safeNextPath } from '@/lib/ui/routes';
import { getPublicSiteConfig } from '@/lib/site_config/service';
import { LoginForm } from './login_form';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: '登录 · 个人知识库',
};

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

  let siteName = '个人知识库';
  let logoUrl = DEFAULT_LOGO_URL;
  let announcement: string | null = null;
  let privacyHref = '/privacy';
  let termsHref = '/terms';
  try {
    const siteConfig = await getPublicSiteConfig();
    siteName = siteConfig.site_name;
    logoUrl = siteConfig.logo_url;
    announcement = siteConfig.announcement;
    privacyHref = resolvePolicyHref(siteConfig.privacy_policy_url, '/privacy');
    termsHref = resolvePolicyHref(siteConfig.terms_url, '/terms');
  } catch {
    // Login stays reachable with safe defaults if public site config is unavailable.
  }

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
    </main>
  );
}
