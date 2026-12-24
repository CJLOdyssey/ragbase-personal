import type { ReactNode } from 'react';
import { AuthAnnouncement } from '@/components/auth/auth_announcement';
import { PublicFooter } from '@/components/ui/public_footer';
import { getPublicSiteConfigSafe } from '@/lib/site_config/public_page';

export const dynamic = 'force-dynamic';

/** Shared public auth layout: announcement bar, page shell and compliance footer. */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const siteConfig = await getPublicSiteConfigSafe();
  return (
    <>
      {siteConfig.announcement ? <AuthAnnouncement announcement={siteConfig.announcement} /> : null}
      <div className="auth-public-shell">
        {children}
        <PublicFooter config={siteConfig} className="auth-public-footer" />
      </div>
    </>
  );
}
