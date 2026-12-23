import type { Metadata } from 'next';
import { PublicPolicyPage } from '@/components/ui/public_policy_page';
import { buildPublicPageMetadata, getPublicSiteConfigSafe } from '@/lib/site_config/public_page';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const config = await getPublicSiteConfigSafe();
  return buildPublicPageMetadata(config, '隐私政策');
}

/** Public privacy page with current factual data-practice disclosure and footer. */
export default async function PrivacyPage() {
  const config = await getPublicSiteConfigSafe();
  return <PublicPolicyPage kind="privacy" config={config} />;
}
