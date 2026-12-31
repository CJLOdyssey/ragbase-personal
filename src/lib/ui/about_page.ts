import { CONTACT_EMAIL } from '@/lib/legal/policy_content';
import {
  DEFAULT_SITE_LOGO_URL,
  DEFAULT_SITE_NAME,
  buildPublicPolicyLinks,
  isAllowedSiteAssetUrl,
  parseSiteConfigView,
  type PublicPolicyLink,
} from '@/lib/ui/site_config';

export interface AboutValueRow {
  label: string;
  value: string;
  kind?: 'version';
}

export interface AboutLegalLink extends PublicPolicyLink {
  icon: 'shield' | 'file-text';
  description: string;
}

export interface AboutViewModel {
  siteName: string;
  /** Safe custom logo URL, or null to render the bundled brand mark. */
  logoUrl: string | null;
  version: string;
  productRows: AboutValueRow[];
  abilityRows: AboutValueRow[];
  legalLinks: AboutLegalLink[];
  support: {
    email: string;
    icpNumber: string | null;
    operator: string;
  };
}

export const ABOUT_PRODUCT_ROWS: readonly AboutValueRow[] = [
  {
    label: '产品定位',
    value: '面向个人的知识库与智能问答工具，支持资料导入、检索、带引用的 AI 问答与数据备份。',
  },
  {
    label: '部署与存储',
    value: '服务端部署，数据存储于 PostgreSQL 数据库与对象存储 API；模型服务 API Key 加密保存。',
  },
];

export const ABOUT_ABILITY_ROWS: readonly AboutValueRow[] = [
  {
    label: '导入格式',
    value: 'PDF / DOCX / PPTX / XLSX / TXT / MD / CSV / JSON / HTML / 图片',
  },
  {
    label: '检索方式',
    value: '全文 / 向量 / 混合检索，多知识库按各库配置联合检索',
  },
  {
    label: '对话模型',
    value: '兼容 OpenAI 接口的对话模型（流式），可按知识库指定文本理解模型',
  },
  {
    label: '隐私说明',
    value: '图片资料与图片附件默认仅存档；仅在为会话配置视觉模型时才会发送给模型；OCR 当前未启用',
  },
];

const LEGAL_LINK_META: Record<
  'privacy' | 'terms',
  { icon: 'shield' | 'file-text'; description: string }
> = {
  privacy: { icon: 'shield', description: '个人信息的收集、使用、存储与保护' },
  terms: { icon: 'file-text', description: '服务规则、账号安全与 AI 生成内容说明' },
};

/** Builds the /about view model from real site configuration + runtime app version. */
export function buildAboutViewModel(input: {
  rawConfig: unknown;
  version: string;
}): AboutViewModel {
  const config = parseSiteConfigView(input.rawConfig);
  const siteName = config.site_name.trim() || DEFAULT_SITE_NAME;
  const rawLogo = config.logo_url.trim();
  const logoUrl =
    rawLogo && rawLogo !== DEFAULT_SITE_LOGO_URL && isAllowedSiteAssetUrl(rawLogo) ? rawLogo : null;
  const icpNumber = config.icp_number?.trim() || null;
  const version = input.version.trim() || '0.0.0';
  const links = buildPublicPolicyLinks(config);
  const legalLinks: AboutLegalLink[] = [
    { ...links[0]!, ...LEGAL_LINK_META.privacy },
    { ...links[1]!, ...LEGAL_LINK_META.terms },
  ];
  return {
    siteName,
    logoUrl,
    version,
    productRows: [{ label: '版本', value: version, kind: 'version' }, ...ABOUT_PRODUCT_ROWS],
    abilityRows: [...ABOUT_ABILITY_ROWS],
    legalLinks,
    support: {
      email: CONTACT_EMAIL,
      icpNumber,
      operator: `${siteName}（个人运营者）`,
    },
  };
}
