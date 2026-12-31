import {
  CONTACT_EMAIL,
  ICP_NUMBER,
  POLICY_EFFECTIVE_DATE,
  POLICY_VERSION,
  PRIVACY_POLICY,
  TERMS_OF_SERVICE,
  type PolicyDocument,
} from '@/lib/legal/policy_content';
import {
  DEFAULT_SITE_LOGO_URL,
  DEFAULT_SITE_NAME,
  buildPublicPolicyLinks,
  isAllowedSiteAssetUrl,
  parseSiteConfigView,
  type PublicPolicyLink,
} from '@/lib/ui/site_config';

export type LegalDocumentKind = 'privacy' | 'terms';

export interface LegalSectionModel {
  id: string;
  heading: string;
  paragraphs: string[];
  bullets: string[];
}

export interface LegalFooterLink extends PublicPolicyLink {
  active: boolean;
}

export interface PublicLegalViewModel {
  kind: LegalDocumentKind;
  title: string;
  lead: string;
  version: string;
  effectiveDate: string;
  operator: string;
  sections: LegalSectionModel[];
  footerLinks: LegalFooterLink[];
  siteName: string;
  logoUrl: string | null;
  icpNumber: string | null;
  contactEmail: string;
  back: {
    loggedIn: boolean;
    href: string;
    label: string;
    brandAriaLabel: string;
  };
}

function rewriteLegalText(text: string, siteName: string, icpNumber: string | null): string {
  let next = text;
  if (next.includes('RagBase')) {
    next = next.replace(/RagBase/g, siteName);
  }
  if (icpNumber && next.includes(ICP_NUMBER)) {
    next = next.replace(
      new RegExp(ICP_NUMBER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'),
      icpNumber,
    );
  }
  return next;
}

function isIcpBullet(text: string): boolean {
  const compact = text.replace(/\s+/g, '');
  return compact.startsWith('备案号：') || compact.startsWith('备案号:');
}

/** Builds the /privacy and /terms view model from real site configuration + policy content. */
export function buildPublicLegalViewModel(input: {
  kind: LegalDocumentKind;
  rawConfig: unknown;
  loggedIn: boolean;
}): PublicLegalViewModel {
  const config = parseSiteConfigView(input.rawConfig);
  const siteName = config.site_name.trim() || DEFAULT_SITE_NAME;
  const icpNumber = config.icp_number?.trim() || null;
  const rawLogo = config.logo_url.trim();
  const logoUrl =
    rawLogo && rawLogo !== DEFAULT_SITE_LOGO_URL && isAllowedSiteAssetUrl(rawLogo) ? rawLogo : null;
  const doc: PolicyDocument = input.kind === 'terms' ? TERMS_OF_SERVICE : PRIVACY_POLICY;
  const sections: LegalSectionModel[] = doc.sections.map((section, index) => ({
    id: `sec-${index + 1}`,
    heading: rewriteLegalText(section.heading, siteName, icpNumber),
    paragraphs: (section.paragraphs ?? []).map((text) =>
      rewriteLegalText(text, siteName, icpNumber),
    ),
    bullets: (section.bullets ?? [])
      .filter((text) => icpNumber !== null || !isIcpBullet(text))
      .map((text) => rewriteLegalText(text, siteName, icpNumber)),
  }));
  const links = buildPublicPolicyLinks(config);
  const footerLinks: LegalFooterLink[] = [
    { ...links[0]!, active: input.kind === 'privacy' },
    { ...links[1]!, active: input.kind === 'terms' },
  ];
  const homeHref = input.loggedIn ? '/about' : '/login';
  return {
    kind: input.kind,
    title: rewriteLegalText(doc.title, siteName, icpNumber),
    lead: rewriteLegalText(doc.lead, siteName, icpNumber),
    version: POLICY_VERSION,
    effectiveDate: POLICY_EFFECTIVE_DATE,
    operator: `${siteName}（个人运营者）`,
    sections,
    footerLinks,
    siteName,
    logoUrl,
    icpNumber,
    contactEmail: CONTACT_EMAIL,
    back: {
      loggedIn: input.loggedIn,
      href: homeHref,
      label: input.loggedIn ? '返回关于' : '返回登录',
      brandAriaLabel: `${siteName}${input.loggedIn ? ' 关于页' : ' 登录页'}`,
    },
  };
}
