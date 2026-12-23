import Image from 'next/image';
import Link from 'next/link';
import { BrandLogo } from '@/components/icons';
import { PublicFooter } from '@/components/ui/public_footer';
import { DEFAULT_SITE_LOGO_URL, type SiteConfigView } from '@/lib/ui/site_config';

export type PublicPolicyKind = 'privacy' | 'terms';

interface PolicySection {
  heading: string;
  paragraphs: readonly string[];
}

const POLICY_CONTENT: Record<
  PublicPolicyKind,
  {
    title: string;
    lead: string;
    notice: string;
    sections: readonly PolicySection[];
  }
> = {
  privacy: {
    title: '隐私政策',
    lead: '了解本服务如何处理你的账号、知识与对话数据。',
    notice:
      '正式隐私政策文本尚待运营方确认，将在上线前发布。以下说明仅介绍当前版本的真实数据处理方式，不构成最终法律文本。',
    sections: [
      {
        heading: '我们处理哪些信息',
        paragraphs: [
          '账号信息：登录邮箱、邮箱验证状态、账号角色与必要的会话凭证。',
          '业务内容：你创建的知识库、上传的资料、解析出的文本与分块、对话内容、附件引用及长期记忆。',
          '服务配置与用量：模型服务配置（密钥仅由服务端加密保存并显示尾号）、用量事件、检索日志与任务状态。',
          '运行记录：为安全、限流、故障排查与配额控制所必需的请求标识、IP 哈希、审计记录和错误摘要。',
        ],
      },
      {
        heading: '信息如何被使用',
        paragraphs: [
          '用于完成邮箱验证码登录、知识库存储与检索、文档解析与向量化、会话问答、备份恢复及回收站清理。',
          '你启用的模型服务商、对象存储与邮件服务仅在提供对应功能所必需时接收数据；请求不会由浏览器直接发往模型服务商。',
          '我们不会将你的知识库正文用于向其他用户展示；管理员默认不可浏览用户私人内容。',
        ],
      },
      {
        heading: '保存、删除与你的权利',
        paragraphs: [
          '删除的资料、会话与记忆进入回收站，默认保留 30 天后由清理任务彻底删除；你也可以立即彻底删除或清空。',
          '你可以在“数据与回收站”导出标准或加密备份，也可以注销账号；注销后会话立即失效，个人数据进入清理流程，邮箱被匿名化并释放。',
          '如需访问、更正、导出、删除或撤回同意，可使用站内功能或通过正式隐私政策发布后的联系渠道提出请求。',
        ],
      },
    ],
  },
  terms: {
    title: '用户协议',
    lead: '使用本服务前，请了解账号、内容与服务的边界。',
    notice:
      '正式用户协议文本尚待运营方确认，将在上线前发布。以下说明仅介绍当前版本的服务边界，不构成最终法律文本。',
    sections: [
      {
        heading: '服务说明',
        paragraphs: [
          '本服务提供个人知识库、资料解析、检索问答、模型服务配置、长期记忆及数据备份等能力。',
          '问答结果依赖你配置的模型服务与导入资料，可能存在不准确或不完整的情况，请在重要场景中自行核验。',
        ],
      },
      {
        heading: '账号与使用规范',
        paragraphs: [
          '登录采用邮箱验证码方式，请妥善保管邮箱与设备。账号仅限本人使用，不得尝试访问、篡改或干扰其他用户的数据与系统安全。',
          '不得利用本服务上传违法、侵权或恶意内容，不得绕过配额、限流、权限隔离或发起攻击性请求。',
        ],
      },
      {
        heading: '内容、第三方服务与账号注销',
        paragraphs: [
          '你保留输入资料与生成内容的合法权利；为提供存储、检索、解析和问答能力，系统会在必要范围内处理这些内容。',
          '模型、对象存储与邮件等第三方能力可能受其服务条款与可用性影响；请在配置前确认相关服务的使用条件。',
          '账号注销不可恢复，将删除个人数据并使当前会话失效；请在注销前自行导出必要备份。',
        ],
      },
    ],
  },
};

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
              <BrandLogo size={28} />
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
            {content.notice}
          </div>
          {content.sections.map((section) => (
            <section className="public-doc-section" key={section.heading}>
              <h2>{section.heading}</h2>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
            </section>
          ))}
        </article>
      </main>

      <PublicFooter config={config} />
    </div>
  );
}
