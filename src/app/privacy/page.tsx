import type { Metadata } from 'next';
import { PublicPolicyPage } from '@/components/ui/public_policy_page';
import { getPublicLegalContext } from '@/lib/legal/public_legal_context';
import { buildPublicPageMetadata, getPublicSiteConfigSafe } from '@/lib/site_config/public_page';
import { getPublicSiteConfig } from '@/lib/site_config/service';
import { buildPublicLegalViewModel } from '@/lib/ui/public_legal';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const config = await getPublicSiteConfigSafe();
  return buildPublicPageMetadata(config, '隐私政策');
}

/** Public privacy page with current factual data-practice disclosure and footer. */
export default async function PrivacyPage() {
  const [rawConfig, context] = await Promise.all([getPublicSiteConfig(), getPublicLegalContext()]);
  const model = buildPublicLegalViewModel({
    kind: 'privacy',
    rawConfig,
    loggedIn: context.loggedIn,
  });
  return <PublicPolicyPage model={model} initialTheme={context.theme} />;
}
