import type { Metadata } from 'next';
import { PublicPolicyPage } from '@/components/ui/public_policy_page';
import { getPublicLegalContext } from '@/lib/legal/public_legal_context';
import { buildPublicPageMetadata, getPublicSiteConfigSafe } from '@/lib/site_config/public_page';
import { getPublicSiteConfig } from '@/lib/site_config/service';
import { buildPublicLegalViewModel } from '@/lib/ui/public_legal';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const config = await getPublicSiteConfigSafe();
  return buildPublicPageMetadata(config, '用户协议');
}

/** Public terms page with current service-boundary disclosure and footer. */
export default async function TermsPage() {
  const [rawConfig, context] = await Promise.all([getPublicSiteConfig(), getPublicLegalContext()]);
  const model = buildPublicLegalViewModel({
    kind: 'terms',
    rawConfig,
    loggedIn: context.loggedIn,
  });
  return <PublicPolicyPage model={model} initialTheme={context.theme} />;
}
