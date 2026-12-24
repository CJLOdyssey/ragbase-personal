import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { getSessionLookup } from '@/lib/auth/session';
import { safeNextPath } from '@/lib/ui/routes';
import { buildPublicPageMetadata, getPublicSiteConfigSafe } from '@/lib/site_config/public_page';
import { ForgotForm } from './forgot_form';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const config = await getPublicSiteConfigSafe();
  return buildPublicPageMetadata(config, '找回密码');
}

const DEFAULT_LOGO_URL = '/assets/logo/default_logo.svg';

interface ForgotPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function ForgotPage({ searchParams }: ForgotPageProps) {
  const query = await searchParams;
  const nextPath = safeNextPath(first(query.next) ?? null);
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  const loggedIn = Boolean(lookup.user);
  const fromSettings = first(query.from) === 'settings' && loggedIn;
  const initialStep = first(query.step) === 'password' ? 'password' : 'email';
  const siteConfig = await getPublicSiteConfigSafe();
  const logoUrl = siteConfig.logo_url || DEFAULT_LOGO_URL;

  return (
    <ForgotForm
      siteName={siteConfig.site_name}
      customLogoUrl={logoUrl === DEFAULT_LOGO_URL ? null : logoUrl}
      nextPath={nextPath}
      loggedIn={loggedIn}
      fromSettings={fromSettings}
      initialStep={initialStep}
      initialEmail={lookup.user?.email ?? ''}
    />
  );
}
