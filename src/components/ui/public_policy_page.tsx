import Image from 'next/image';
import Link from 'next/link';
import { BrandLogo } from '@/components/icons';
import { PublicFooter } from '@/components/ui/public_footer';
import { DEFAULT_SITE_LOGO_URL, type SiteConfigView } from '@/lib/ui/site_config';
import { PRIVACY_POLICY, TERMS_OF_SERVICE } from '@/lib/legal/policy_content';

export type PublicPolicyKind = 'privacy' | 'terms';

const POLICY_CONTENT = {
  privacy: PRIVACY_POLICY,
  terms: TERMS_OF_SERVICE,
} as const;

export interface PublicPolicyPageProps {
  kind: PublicPolicyKind;
  config: SiteConfigView;
}

/** Shared public legal-page layout with real site branding and compliance footer. */
export function PublicPolicyPage({ kind, config }: PublicPolicyPageProps) {
  const content = POLICY_CONTENT[kind];
  return (
    <div className="public-doc-page">
      <header className="public-doc-header">
        <Link className="public-doc-brand" href="/login" aria-label={`${config.site_name} 登录页`}>
          <span className="public-doc-logo">
            {config.logo_url && config.logo_url !== DEFAULT_SITE_LOGO_URL ? (
              <Image src={config.logo_url} alt="" width={32} height={32} unoptimized />
            ) : (
              <BrandLogo size={34} />
            )}
          </span>
          <span>{config.site_name}</span>
        </Link>
        <Link className="public-doc-back" href="/login">
          返回登录
        </Link>
      </header>

      <main className="public-doc-main">
        <article className="public-doc-card">
          <div className="public-doc-eyebrow">合规与政策</div>
          <h1>{content.title}</h1>
          <p className="public-doc-lead">{content.lead}</p>
          <div className="public-doc-notice" role="note">
            {content.meta}
          </div>
          {content.sections.map((section) => (
            <section className="public-doc-section" key={section.heading}>
              <h2>{section.heading}</h2>
              {section.paragraphs?.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
              {section.bullets ? (
                <ul>
                  {section.bullets.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              ) : null}
            </section>
          ))}
        </article>
      </main>

      <PublicFooter config={config} />
    </div>
  );
}
