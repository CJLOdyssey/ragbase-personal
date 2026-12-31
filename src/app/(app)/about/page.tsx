import Link from 'next/link';
import type { Metadata } from 'next';
import { Icon } from '@/components/icons';
import { ShieldGlyph } from '@/components/ui/shield_glyph';
import { APP_VERSION } from '@/lib/app_metadata';
import { getPublicSiteConfig } from '@/lib/site_config/service';
import { buildPublicPageMetadata, getPublicSiteConfigSafe } from '@/lib/site_config/public_page';
import { buildAboutViewModel } from '@/lib/ui/about_page';
import { DEFAULT_SITE_LOGO_URL } from '@/lib/ui/site_config';
import './about.css';

export async function generateMetadata(): Promise<Metadata> {
  const config = await getPublicSiteConfigSafe();
  return {
    ...buildPublicPageMetadata(config, '关于与协议'),
    description: '查看产品信息、能力与限制、协议入口与支持反馈。',
  };
}

export const dynamic = 'force-dynamic';

/** About & legal entry page: version, brand and compliance data come from runtime + site config. */
export default async function AboutPage() {
  const rawConfig = await getPublicSiteConfig();
  const model = buildAboutViewModel({ rawConfig, version: APP_VERSION });
  return (
    <div className="page-shell fg-ai-page-shell">
      <div className="page-shell__panel">
        <div className="rb-about-page">
          <header className="rb-about-hero">
            <span className="rb-about-logotile" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={model.logoUrl ?? DEFAULT_SITE_LOGO_URL} alt="" width={54} height={54} />
            </span>
            <div className="rb-about-headtext">
              <h1>关于 {model.siteName}</h1>
              <p className="rb-about-sub">答案有据可查的个人知识库助手</p>
            </div>
          </header>
          <section className="rb-about-card" aria-labelledby="rbAboutProduct">
            <div className="rb-about-cardhead">
              <h2 id="rbAboutProduct">产品信息</h2>
              <p>当前部署与版本信息</p>
            </div>
            <dl className="rb-about-rows">
              {model.productRows.map((row) => (
                <div className="rb-about-row" key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>
                    {row.kind === 'version' ? (
                      <>
                        <span className="rb-about-ver">{row.value}</span>
                        <span className="rb-about-tag">个人版</span>
                      </>
                    ) : (
                      row.value
                    )}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="rb-about-card" aria-labelledby="rbAboutAbility">
            <div className="rb-about-cardhead">
              <h2 id="rbAboutAbility">能力与限制</h2>
              <p>支持的文件、检索与模型能力</p>
            </div>
            <dl className="rb-about-rows">
              {model.abilityRows.map((row) => (
                <div className="rb-about-row" key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>{row.value}</dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="rb-about-card" aria-labelledby="rbAboutLegal">
            <div className="rb-about-cardhead">
              <h2 id="rbAboutLegal">协议与政策</h2>
              <p>了解数据如何被处理，以及使用服务的规则</p>
            </div>
            <div className="rb-about-links">
              {model.legalLinks.map((link) => (
                <Link
                  key={link.href}
                  className="rb-about-linkrow"
                  href={link.href}
                  {...(link.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
                >
                  <span className="rb-about-linkicon" aria-hidden="true">
                    {link.icon === 'shield' ? (
                      <ShieldGlyph size={18} />
                    ) : (
                      <Icon name="file-text" size={18} />
                    )}
                  </span>
                  <span className="rb-about-linktext">
                    <b>{link.label}</b>
                    <small>{link.description}</small>
                  </span>
                  <span className="rb-about-linkarrow" aria-hidden="true">
                    {link.external ? (
                      <span className="rb-about-linkext">
                        外部页面
                        <Icon name="external-link" size={12} />
                      </span>
                    ) : (
                      <Icon name="chevron-right" size={16} />
                    )}
                  </span>
                </Link>
              ))}
            </div>
          </section>
          <section className="rb-about-card" aria-labelledby="rbAboutSupport">
            <div className="rb-about-cardhead">
              <h2 id="rbAboutSupport">支持与反馈</h2>
              <p>遇到问题或需要数据协助时联系我们</p>
            </div>
            <div className="rb-about-support">
              <div className="rb-about-srow">
                <span>联系邮箱</span>
                <b>
                  <a className="rb-about-inlinelink" href={`mailto:${model.support.email}`}>
                    {model.support.email}
                  </a>
                </b>
              </div>
              {model.support.icpNumber ? (
                <div className="rb-about-srow">
                  <span>备案信息</span>
                  <b>{model.support.icpNumber}</b>
                </div>
              ) : null}
              <div className="rb-about-srow">
                <span>运营方</span>
                <b>{model.support.operator}</b>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
