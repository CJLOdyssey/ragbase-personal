'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { BrandLogo, Icon } from '@/components/icons';
import { useToast } from '@/components/ui/toast';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  buildSiteConfigPatch,
  countDirtySiteConfig,
  DEFAULT_SITE_LOGO_URL,
  isAllowedSiteAssetUrl,
  parseSiteConfigView,
  SITE_CONFIG_LIMITS,
  toSiteConfigDraft,
  validateSiteConfigDraft,
  type SiteConfigDraft,
  type SiteConfigFieldErrors,
  type SiteConfigView,
} from '@/lib/ui/site_config';

type BusyOperation = 'save' | 'upload' | null;

interface UploadNotice {
  kind: 'success' | 'error';
  message: string;
}

export interface SiteConfigAdminClientProps {
  initialConfig: SiteConfigView;
  adminEmail: string;
}

function inputClassName(hasError: boolean): string {
  return `rag-admin-input${hasError ? ' invalid' : ''}`;
}

/** Admin site configuration form backed by real PATCH and Logo upload APIs. */
export function SiteConfigAdminClient({ initialConfig, adminEmail }: SiteConfigAdminClientProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [saved, setSaved] = useState<SiteConfigView>(initialConfig);
  const [draft, setDraft] = useState<SiteConfigDraft>(() => toSiteConfigDraft(initialConfig));
  const [errors, setErrors] = useState<SiteConfigFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<UploadNotice | null>(null);
  const [busy, setBusy] = useState<BusyOperation>(null);
  const busyRef = useRef(false);
  const savedRef = useRef(saved);
  const aliveRef = useRef(true);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const dirtyCount = countDirtySiteConfig(saved, draft);
  const announcementLength = Array.from(draft.announcement).length;
  const logoPreview =
    draft.logo_url && isAllowedSiteAssetUrl(draft.logo_url)
      ? draft.logo_url
      : DEFAULT_SITE_LOGO_URL;

  function updateField(field: keyof SiteConfigDraft, value: string) {
    if (busyRef.current) {
      return;
    }
    setDraft((current) => ({ ...current, [field]: value }));
    setErrors((current) => {
      if (!current[field]) {
        return current;
      }
      const next = { ...current };
      delete next[field];
      return next;
    });
    setFormError(null);
    if (field === 'logo_url') {
      setUploadNotice(null);
    }
  }

  function resetDraft() {
    if (busyRef.current) {
      return;
    }
    setDraft(toSiteConfigDraft(savedRef.current));
    setErrors({});
    setFormError(null);
    setUploadNotice(null);
    showToast('已还原未保存的更改', 'info');
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyRef.current) {
      return;
    }
    const fieldErrors = validateSiteConfigDraft(draft);
    if (Object.keys(fieldErrors).length > 0) {
      setErrors(fieldErrors);
      setFormError('请先修正标出的字段后再保存');
      return;
    }
    const patch = buildSiteConfigPatch(savedRef.current, draft);
    if (Object.keys(patch).length === 0) {
      showToast('没有需要保存的更改', 'info');
      return;
    }

    busyRef.current = true;
    setBusy('save');
    setFormError(null);
    try {
      const payload = await apiRequest<unknown>('/api/v1/admin/site-config', {
        method: 'PATCH',
        body: patch,
      });
      const next = parseSiteConfigView(payload);
      savedRef.current = next;
      if (!aliveRef.current) {
        return;
      }
      setSaved(next);
      setDraft(toSiteConfigDraft(next));
      setErrors({});
      showToast('站点配置已保存并生效', 'success');
      router.refresh();
    } catch (caught) {
      if (!aliveRef.current) {
        return;
      }
      const message = getApiErrorMessage(caught, '保存失败，请稍后重试');
      setFormError(message);
      showToast('保存失败，请检查填写内容后重试', 'error');
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(null);
      }
    }
  }

  async function handleLogoSelected(file: File | undefined) {
    if (!file || busyRef.current) {
      return;
    }
    if (file.size <= 0) {
      setUploadNotice({ kind: 'error', message: 'Logo 文件不能为空，请重新选择' });
      return;
    }
    if (file.size > SITE_CONFIG_LIMITS.logoBytes) {
      setUploadNotice({ kind: 'error', message: 'Logo 文件不能超过 2MB，请压缩后重试' });
      return;
    }
    busyRef.current = true;
    setBusy('upload');
    setUploadNotice(null);
    setFormError(null);
    const form = new FormData();
    form.append('file', file);
    try {
      const payload = await apiRequest<{ logo_url?: unknown; site_config?: unknown }>(
        '/api/v1/admin/site-config/logo',
        { method: 'POST', body: form },
      );
      const next = parseSiteConfigView(payload.site_config);
      const logoUrl =
        typeof payload.logo_url === 'string' && payload.logo_url.trim()
          ? payload.logo_url.trim()
          : next.logo_url;
      const merged: SiteConfigView = { ...next, logo_url: logoUrl };
      savedRef.current = merged;
      if (!aliveRef.current) {
        return;
      }
      setSaved(merged);
      setDraft((current) => ({ ...current, logo_url: merged.logo_url }));
      setErrors((current) => {
        const nextErrors = { ...current };
        delete nextErrors.logo_url;
        return nextErrors;
      });
      setUploadNotice({ kind: 'success', message: 'Logo 已上传并生效' });
      showToast('Logo 已上传并生效', 'success');
      router.refresh();
    } catch (caught) {
      if (!aliveRef.current) {
        return;
      }
      const message = getApiErrorMessage(caught, 'Logo 上传失败，请检查文件后重试');
      setUploadNotice({ kind: 'error', message });
      showToast('Logo 上传失败', 'error');
    } finally {
      busyRef.current = false;
      if (aliveRef.current) {
        setBusy(null);
      }
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  const operationLocked = busy !== null;
  const statusText = busy
    ? busy === 'upload'
      ? '正在上传 Logo…'
      : '正在保存…'
    : dirtyCount > 0
      ? `已更改 ${dirtyCount} 项`
      : '配置已保存';

  return (
    <div className="page-shell fg-ai-page-shell">
      <div className="page-shell__panel">
        <div className="page rag-settings-page rag-admin-site-page">
          <div className="rag-settings-top">
            <div className="rag-settings-topin">
              <div className="rag-settings-avatar" aria-hidden="true">
                <Icon name="key" size={20} />
              </div>
              <div className="rag-settings-titletxt">
                <h1>站点配置</h1>
                <p>管理站点品牌、合规信息与全站公告</p>
              </div>
              <span className="rag-admin-role-pill">
                <Icon name="lock" size={13} />
                仅管理员可见
              </span>
            </div>
          </div>

          <div className="rag-settings-scroll">
            <div className="rag-settings-wrap">
              <div className="rag-admin-site-main">
                <div className="rag-settings-head">
                  <div>
                    <div className="rag-settings-eyebrow">站点管理</div>
                    <h2>品牌与公开信息</h2>
                    <p>保存后立即影响登录页、工作台侧栏、公开协议页与页脚。</p>
                  </div>
                </div>

                <form className="rag-admin-site-form" onSubmit={handleSave} noValidate>
                  {formError ? (
                    <div className="rag-admin-alert" role="alert">
                      <Icon name="alert-circle" size={15} />
                      <span>{formError}</span>
                    </div>
                  ) : null}

                  <section
                    className="rag-settings-card rag-admin-card"
                    aria-labelledby="brandSection"
                  >
                    <div className="rag-admin-card-head">
                      <h3 id="brandSection">品牌与外观</h3>
                      <p>站点名称、Logo 与浏览器图标。</p>
                    </div>

                    <div className="rag-admin-field">
                      <label className="rag-admin-label" htmlFor="siteName">
                        站点名称
                      </label>
                      <input
                        id="siteName"
                        name="site_name"
                        className={inputClassName(Boolean(errors.site_name))}
                        value={draft.site_name}
                        maxLength={SITE_CONFIG_LIMITS.siteName}
                        disabled={operationLocked}
                        aria-invalid={errors.site_name ? true : undefined}
                        aria-describedby={errors.site_name ? 'siteNameError' : 'siteNameHint'}
                        onChange={(event) => updateField('site_name', event.target.value)}
                      />
                      <div className="rag-admin-hint" id="siteNameHint">
                        显示在登录页、工作台品牌区和公开页页脚，最多 80 个字符。
                      </div>
                      {errors.site_name ? (
                        <div className="rag-admin-error" id="siteNameError" role="alert">
                          {errors.site_name}
                        </div>
                      ) : null}
                    </div>

                    <div className="rag-admin-field">
                      <div className="rag-admin-label">Logo</div>
                      <div className="rag-admin-logo-row">
                        <div className="rag-admin-logo-preview">
                          {logoPreview !== DEFAULT_SITE_LOGO_URL ? (
                            <Image
                              key={logoPreview}
                              src={logoPreview}
                              alt="当前 Logo 预览"
                              width={56}
                              height={56}
                              unoptimized
                            />
                          ) : (
                            <BrandLogo size={36} />
                          )}
                        </div>
                        <div className="rag-admin-logo-actions">
                          <input
                            ref={fileInputRef}
                            id="siteLogoFile"
                            className="rag-admin-file-input"
                            type="file"
                            accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml"
                            disabled={operationLocked}
                            onChange={(event) => void handleLogoSelected(event.target.files?.[0])}
                          />
                          <button
                            type="button"
                            className="btn btn-secondary"
                            disabled={operationLocked}
                            onClick={() => fileInputRef.current?.click()}
                          >
                            <Icon name="upload" size={14} />
                            {busy === 'upload' ? '上传中…' : '上传新 Logo'}
                          </button>
                          <span className="rag-admin-hint">
                            PNG / JPG / WebP / SVG，≤ 2MB；位图 32–2000 px，SVG 需为安全静态图形。
                          </span>
                        </div>
                      </div>
                      <label className="rag-admin-label rag-admin-label-sub" htmlFor="logoUrl">
                        Logo 地址
                      </label>
                      <input
                        id="logoUrl"
                        name="logo_url"
                        className={inputClassName(Boolean(errors.logo_url))}
                        value={draft.logo_url}
                        disabled={operationLocked}
                        aria-invalid={errors.logo_url ? true : undefined}
                        onChange={(event) => updateField('logo_url', event.target.value)}
                      />
                      {errors.logo_url ? (
                        <div className="rag-admin-error" role="alert">
                          {errors.logo_url}
                        </div>
                      ) : null}
                      {uploadNotice ? (
                        <div
                          className={`rag-admin-upload-notice ${uploadNotice.kind}`}
                          role={uploadNotice.kind === 'error' ? 'alert' : 'status'}
                        >
                          {uploadNotice.message}
                        </div>
                      ) : null}
                    </div>

                    <div className="rag-admin-field">
                      <label className="rag-admin-label" htmlFor="faviconUrl">
                        Favicon 地址
                      </label>
                      <input
                        id="faviconUrl"
                        name="favicon_url"
                        className={inputClassName(Boolean(errors.favicon_url))}
                        value={draft.favicon_url}
                        disabled={operationLocked}
                        placeholder="/assets/logo/default_favicon.svg 或 https://…"
                        aria-invalid={errors.favicon_url ? true : undefined}
                        onChange={(event) => updateField('favicon_url', event.target.value)}
                      />
                      <div className="rag-admin-hint">
                        可留空；仅允许站内 /assets/ 路径或 HTTPS 地址。
                      </div>
                      {errors.favicon_url ? (
                        <div className="rag-admin-error" role="alert">
                          {errors.favicon_url}
                        </div>
                      ) : null}
                    </div>
                  </section>

                  <section
                    className="rag-settings-card rag-admin-card"
                    aria-labelledby="complianceSection"
                  >
                    <div className="rag-admin-card-head">
                      <h3 id="complianceSection">合规与公开内容</h3>
                      <p>备案号、协议地址与全站公告均实时来自服务端配置。</p>
                    </div>

                    <div className="rag-admin-field">
                      <label className="rag-admin-label" htmlFor="icpNumber">
                        ICP 备案号
                      </label>
                      <input
                        id="icpNumber"
                        name="icp_number"
                        className={inputClassName(Boolean(errors.icp_number))}
                        value={draft.icp_number}
                        disabled={operationLocked}
                        placeholder="例如：粤ICP备xxxxxxxx号-1"
                        aria-invalid={errors.icp_number ? true : undefined}
                        onChange={(event) => updateField('icp_number', event.target.value)}
                      />
                      <div className="rag-admin-hint">
                        留空时公开页脚与关于页不展示备案项；填写后链接至工信部备案系统。
                      </div>
                      {errors.icp_number ? (
                        <div className="rag-admin-error" role="alert">
                          {errors.icp_number}
                        </div>
                      ) : null}
                    </div>

                    <div className="rag-admin-two-col">
                      <div className="rag-admin-field">
                        <label className="rag-admin-label" htmlFor="privacyPolicyUrl">
                          隐私政策地址
                        </label>
                        <input
                          id="privacyPolicyUrl"
                          name="privacy_policy_url"
                          className={inputClassName(Boolean(errors.privacy_policy_url))}
                          value={draft.privacy_policy_url}
                          disabled={operationLocked}
                          placeholder="#/privacy 或 https://…"
                          aria-invalid={errors.privacy_policy_url ? true : undefined}
                          onChange={(event) =>
                            updateField('privacy_policy_url', event.target.value)
                          }
                        />
                        {errors.privacy_policy_url ? (
                          <div className="rag-admin-error" role="alert">
                            {errors.privacy_policy_url}
                          </div>
                        ) : (
                          <div className="rag-admin-hint">留空使用站内 /privacy 页面。</div>
                        )}
                      </div>
                      <div className="rag-admin-field">
                        <label className="rag-admin-label" htmlFor="termsUrl">
                          用户协议地址
                        </label>
                        <input
                          id="termsUrl"
                          name="terms_url"
                          className={inputClassName(Boolean(errors.terms_url))}
                          value={draft.terms_url}
                          disabled={operationLocked}
                          placeholder="#/terms 或 https://…"
                          aria-invalid={errors.terms_url ? true : undefined}
                          onChange={(event) => updateField('terms_url', event.target.value)}
                        />
                        {errors.terms_url ? (
                          <div className="rag-admin-error" role="alert">
                            {errors.terms_url}
                          </div>
                        ) : (
                          <div className="rag-admin-hint">留空使用站内 /terms 页面。</div>
                        )}
                      </div>
                    </div>

                    <div className="rag-admin-field">
                      <div className="rag-admin-label-row">
                        <label className="rag-admin-label" htmlFor="announcement">
                          全站公告
                        </label>
                        <span className="rag-admin-counter">{announcementLength}/500</span>
                      </div>
                      <textarea
                        id="announcement"
                        name="announcement"
                        className={`rag-admin-input rag-admin-textarea${
                          errors.announcement ? ' invalid' : ''
                        }`}
                        rows={4}
                        value={draft.announcement}
                        maxLength={SITE_CONFIG_LIMITS.announcement}
                        disabled={operationLocked}
                        placeholder="留空不展示。公告将显示在登录页和工作台顶部，可被用户关闭。"
                        aria-invalid={errors.announcement ? true : undefined}
                        onChange={(event) => updateField('announcement', event.target.value)}
                      />
                      <div className="rag-admin-hint">纯文本，最多 500 个字符，不支持 HTML。</div>
                      {errors.announcement ? (
                        <div className="rag-admin-error" role="alert">
                          {errors.announcement}
                        </div>
                      ) : null}
                    </div>
                  </section>

                  <section
                    className="rag-settings-card rag-admin-card"
                    aria-labelledby="accountSection"
                  >
                    <div className="rag-admin-card-head">
                      <h3 id="accountSection">账号安全</h3>
                      <p>当前管理员身份与敏感操作入口。</p>
                    </div>
                    <div className="rag-admin-account-row">
                      <div>
                        <div className="rag-admin-account-label">当前管理员邮箱</div>
                        <div className="rag-admin-account-value">{adminEmail}</div>
                      </div>
                      <span className="rag-admin-secure-pill">
                        <Icon name="lock" size={13} />
                        管理员
                      </span>
                    </div>
                    <div className="rag-admin-account-note">
                      登录方式为邮箱验证码，不保存长期密码；管理员权限由账号角色与当前服务端
                      <code>ADMIN_EMAILS</code> 清单双重校验。
                    </div>
                    <div className="rag-admin-account-links">
                      <Link className="btn btn-secondary" href="/settings/data">
                        数据与回收站
                      </Link>
                      <Link className="btn btn-secondary" href="/settings/general">
                        通用设置
                      </Link>
                    </div>
                  </section>

                  <div className="rag-admin-savebar">
                    <div className="rag-admin-savein">
                      <span
                        className={`rag-admin-save-status${dirtyCount > 0 ? ' dirty' : ''}`}
                        role="status"
                      >
                        {statusText}
                      </span>
                      <div className="rag-admin-save-actions">
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={operationLocked || dirtyCount === 0}
                          onClick={resetDraft}
                        >
                          还原
                        </button>
                        <button
                          type="submit"
                          className="btn btn-primary"
                          disabled={operationLocked || dirtyCount === 0}
                        >
                          {busy === 'save' ? '保存中…' : '保存配置'}
                        </button>
                      </div>
                    </div>
                  </div>
                </form>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
