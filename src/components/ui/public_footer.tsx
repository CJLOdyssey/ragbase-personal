import Link from 'next/link';
import { buildPublicFooterModel, type SiteConfigView } from '@/lib/ui/site_config';

type FooterConfig = Pick<
  SiteConfigView,
  'site_name' | 'icp_number' | 'privacy_policy_url' | 'terms_url'
>;

export interface PublicFooterProps {
  config: FooterConfig;
  className?: string;
}

/** Public compliance footer shared by login, privacy and terms pages. */
export function PublicFooter({ config, className }: PublicFooterProps) {
  const model = buildPublicFooterModel(config);
  return (
    <footer
      className={`public-footer${className ? ` ${className}` : ''}`}
      aria-label="公开站点页脚"
    >
      <div className="public-footer-inner">
        <span className="public-footer-brand">© {model.siteName}</span>
        {model.icpNumber ? (
          <a
            className="public-footer-link"
            href="https://beian.miit.gov.cn/"
            target="_blank"
            rel="noopener noreferrer"
          >
            {model.icpNumber}
          </a>
        ) : null}
        <nav className="public-footer-links" aria-label="协议与政策">
          {model.privacyExternal ? (
            <a
              className="public-footer-link"
              href={model.privacyHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              隐私政策
            </a>
          ) : (
            <Link className="public-footer-link" href={model.privacyHref}>
              隐私政策
            </Link>
          )}
          {model.termsExternal ? (
            <a
              className="public-footer-link"
              href={model.termsHref}
              target="_blank"
              rel="noopener noreferrer"
            >
              用户协议
            </a>
          ) : (
            <Link className="public-footer-link" href={model.termsHref}>
              用户协议
            </Link>
          )}
        </nav>
      </div>
    </footer>
  );
}
