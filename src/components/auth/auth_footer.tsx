export interface AuthFooterProps {
  /** 站点配置的 ICP 备案号；未配置时只展示联系邮箱。 */
  icpNumber: string | null;
}

/**
 * 认证页页脚（登录 / 注册 / 找回密码）：单行展示备案号与支持邮箱。
 * 不复用带站点名与协议链接的公开页脚，协议入口保留在表单协议行内。
 */
export function AuthFooter({ icpNumber }: AuthFooterProps) {
  const icp = icpNumber?.trim();
  return (
    <footer className="public-footer auth-public-footer" aria-label="公开站点页脚">
      <div className="public-footer-inner">
        {icp ? (
          <>
            <span className="public-footer-icp">{icp}</span>
            <span className="public-footer-dot" aria-hidden="true">
              ·
            </span>
          </>
        ) : null}
        <a className="public-footer-link" href="mailto:support@odopen.top">
          support@odopen.top
        </a>
      </div>
    </footer>
  );
}
