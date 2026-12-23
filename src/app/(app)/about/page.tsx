import Link from 'next/link';
import type { Metadata } from 'next';
import { APP_VERSION } from '@/lib/app_metadata';
import { getPublicSiteConfig } from '@/lib/site_config/service';
import { aboutHeading, buildAboutRows } from '@/lib/ui/settings_general';
import { buildPublicPageMetadata, getPublicSiteConfigSafe } from '@/lib/site_config/public_page';

export async function generateMetadata(): Promise<Metadata> {
  const config = await getPublicSiteConfigSafe();
  return {
    ...buildPublicPageMetadata(config, '关于'),
    description: '查看应用版本、能力说明与站点合规信息。',
  };
}

export const dynamic = 'force-dynamic';

/** Public about page whose version and compliance details come from runtime + site config. */
export default async function AboutPage() {
  const config = await getPublicSiteConfig();
  const rows = buildAboutRows(config, APP_VERSION);
  return (
    <div className="page-shell fg-ai-page-shell">
      <div className="page-shell__panel">
        <div className="rag-about-page">
          <h2>{aboutHeading(config.site_name)}</h2>
          <p className="rag-about-sub">答案有据可查的企业知识库助手</p>
          {rows.map((row) => (
            <div className="rag-about-row" key={row.label}>
              <span>{row.label}</span>
              <b>
                {row.value}
                {row.links?.length ? (
                  <span className="rag-about-links">
                    {row.links.map((link, index) => (
                      <span key={link.href}>
                        {index > 0 ? ' · ' : null}
                        {link.href.startsWith('https://') ? (
                          <a href={link.href} target="_blank" rel="noopener noreferrer">
                            {link.label}
                          </a>
                        ) : (
                          <Link href={link.href}>{link.label}</Link>
                        )}
                      </span>
                    ))}
                  </span>
                ) : null}
              </b>
            </div>
          ))}
          <div className="rag-about-actions">
            <Link className="btn btn-primary" href="/">
              返回对话
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
