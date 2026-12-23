import type { Metadata } from 'next';
import { PublicPolicyPage } from '@/components/ui/public_policy_page';
import { buildPublicPageMetadata, getPublicSiteConfigSafe } from '@/lib/site_config/public_page';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const config = await getPublicSiteConfigSafe();
  return buildPublicPageMetadata(config, '用户协议');
}

/** Public terms page with current service-boundary disclosure and footer. */
export default async function TermsPage() {
  const config = await getPublicSiteConfigSafe();
  return <PublicPolicyPage kind="terms" config={config} />;
}
