'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { Icon } from '@/components/icons';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  DEFAULT_SITE_FAVICON_URL,
  DEFAULT_SITE_LOGO_URL,
  SITE_ASSET_ACCEPT,
  SITE_CONFIG_LIMITS,
  buildSiteConfigPatch,
  countDirtySiteConfig,
  isAllowedSiteAssetUrl,
  parseSiteConfigView,
  toSiteConfigDraft,
  validateSiteAssetFile,
  validateSiteConfigDraft,
  type SiteAssetKind,
  type SiteConfigDraft,
  type SiteConfigFieldErrors,
  type SiteConfigView,
} from '@/lib/ui/site_config';
import { useToast } from '@/components/ui/toast';
import './site_config.css';

export interface SiteConfigAdminClientProps {
  initialConfig: SiteConfigView;
}

type UploadNotice = {
  target: SiteAssetKind;
  kind: 'success' | 'error';
  message: string;
};

function customPreviewUrl(url: string, defaultUrl: string): string | null {
  const trimmed = url.trim();
  if (!trimmed || trimmed === defaultUrl) return null;
  return isAllowedSiteAssetUrl(trimmed) ? trimmed : null;
}

function assetNoun(kind: SiteAssetKind): string {
  return kind === 'favicon' ? '浏览器图标' : 'Logo ';
}

export function SiteConfigAdminClient({ initialConfig }: SiteConfigAdminClientProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const logoInputRef = useRef<HTMLInputElement>(null);
  const faviconInputRef = useRef<HTMLInputElement>(null);

  const [saved, setSaved] = useState<SiteConfigView>(() => parseSiteConfigView(initialConfig));
  const [draft, setDraft] = useState<SiteConfigDraft>(() => toSiteConfigDraft(saved));
  const [errors, setErrors] = useState<SiteConfigFieldErrors>({});
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState<UploadNotice | null>(null);
  const [busy, setBusy] = useState<'logo' | 'favicon' | 'save' | null>(null);

  const dirtyCount = useMemo(() => countDirtySiteConfig(saved, draft), [saved, draft]);
  const nameLength = Array.from(draft.site_name).length;

  const logoPreview = customPreviewUrl(saved.logo_url, DEFAULT_SITE_LOGO_URL);
  const faviconPreview = customPreviewUrl(saved.favicon_url ?? '', DEFAULT_SITE_FAVICON_URL);

  const updateField = useCallback((key: keyof SiteConfigDraft, value: string) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setFormError('');
  }, []);

  const handleReset = useCallback(() => {
    setDraft(toSiteConfigDraft(saved));
    setErrors({});
    setFormError('');
    setNotice(null);
    showToast('已还原未保存的更改');
  }, [saved, showToast]);

  const handleSave = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (busy) return;
      const fieldErrors = validateSiteConfigDraft(draft);
      if (Object.keys(fieldErrors).length > 0) {
        setErrors(fieldErrors);
        setFormError('请先修正标出的字段后再保存');
        requestAnimationFrame(() => {
          const first = document.querySelector<HTMLElement>('.rb-sitecfg [aria-invalid="true"]');
          if (first) {
            first.focus({ preventScroll: true });
            first.scrollIntoView?.({ block: 'center', behavior: 'auto' });
          }
        });
        return;
      }
      const patch = buildSiteConfigPatch(saved, draft);
      if (Object.keys(patch).length === 0) {
        showToast('没有需要保存的更改', 'info');
        return;
      }
      setBusy('save');
      setFormError('');
      try {
        const response = await apiRequest<unknown>('/api/v1/admin/site-config', {
          method: 'PATCH',
          body: patch,
        });
        const next = parseSiteConfigView(response);
        setSaved(next);
        setDraft(toSiteConfigDraft(next));
        setErrors({});
        setNotice(null);
        showToast('站点配置已保存并生效');
        router.refresh();
      } catch (error) {
        setFormError(getApiErrorMessage(error, '保存失败，请稍后重试'));
      } finally {
        setBusy(null);
      }
    },
    [busy, draft, router, saved, showToast],
  );

  const handleAssetSelected = useCallback(
    async (kind: SiteAssetKind, event: ChangeEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const file = input.files?.[0];
      if (!file) return;
      const noun = assetNoun(kind);
      const clientError = validateSiteAssetFile(file, kind);
      if (clientError) {
        setNotice({ target: kind, kind: 'error', message: clientError });
        input.value = '';
        return;
      }
      if (busy) {
        input.value = '';
        return;
      }
      setBusy(kind);
      const form = new FormData();
      form.append('kind', kind);
      form.append('file', file, file.name);
      try {
        const response = await apiRequest<{ site_config: unknown }>(
          '/api/v1/admin/site-config/logo',
          { method: 'POST', body: form },
        );
        setSaved(parseSiteConfigView(response.site_config));
        setNotice({ target: kind, kind: 'success', message: `${noun}已上传并生效` });
        router.refresh();
      } catch (error) {
        setNotice({
          target: kind,
          kind: 'error',
          message: getApiErrorMessage(error, `${noun}上传失败，请稍后重试`),
        });
      } finally {
        setBusy(null);
        input.value = '';
      }
    },
    [busy, router],
  );

  const noticeMarkup = (target: SiteAssetKind, id: string) => {
    const current = notice && notice.target === target ? notice : null;
    return (
      <div
        className={`rb-sitecfg-uploadNotice${current ? ` ${current.kind}` : ''}`}
        id={id}
        aria-live="polite"
        role={current?.kind === 'error' ? 'alert' : 'status'}
      >
        {current?.message ?? ''}
      </div>
    );
  };

  const fieldClass = (key: keyof SiteConfigDraft) =>
    `rag-admin-input${errors[key] ? ' invalid' : ''}`;
  const describedBy = (key: keyof SiteConfigDraft, inputId: string) =>
    errors[key] ? `${inputId}Error` : `${inputId}Hint`;

  return (
    <div className="page-shell fg-ai-page-shell">
      <div className="page-shell__panel">
        <div className="page rag-admin-site-page rb-sitecfg">
          <form className="rb-sitecfg-form" id="siteCfgForm" onSubmit={handleSave} noValidate>
            <div className="rb-sitecfg-scroll">
              <div className="rb-sitecfg-wrap">
                <header className="rb-sitecfg-head">
                  <div className="rb-sitecfg-headmain">
                    <h1 className="rb-sitecfg-title">品牌与备案信息</h1>
                    <p className="rb-sitecfg-sub">
                      设置站点名称、Logo、浏览器图标与备案号，保存后同步到登录页、工作台侧栏和公开页面。
                    </p>
                  </div>
                  <span className="rb-sitecfg-pill">
                    <Icon name="lock" size={13} />
                    仅管理员可见
                  </span>
                </header>
                {formError ? (
                  <div className="rb-sitecfg-alert" id="psAdminFormAlert" role="alert">
                    <Icon name="alert-circle" size={15} />
                    <span>{formError}</span>
                  </div>
                ) : null}
                <div className="rb-sitecfg-formfields">
                  <section className="rb-sitecfg-card" aria-labelledby="siteCfgBrandTitle">
                    <div className="rb-sitecfg-cardhead">
                      <h2 id="siteCfgBrandTitle">品牌标识</h2>
                      <p>用于登录页、工作台品牌区与浏览器标签。</p>
                    </div>
                    <div className="rb-sitecfg-field">
                      <div className="rb-sitecfg-label">
                        <label className="rb-sitecfg-labelText" htmlFor="siteName">
                          站点名称
                        </label>
                        <span className="rb-sitecfg-count" id="siteNameCount">
                          {nameLength}/{SITE_CONFIG_LIMITS.siteName}
                        </span>
                      </div>
                      <input
                        id="siteName"
                        name="site_name"
                        className={fieldClass('site_name')}
                        value={draft.site_name}
                        maxLength={SITE_CONFIG_LIMITS.siteName}
                        autoComplete="off"
                        required
                        aria-invalid={errors.site_name ? true : undefined}
                        aria-describedby={describedBy('site_name', 'siteName')}
                        onChange={(event) => updateField('site_name', event.target.value)}
                      />
                      <div className="rb-sitecfg-hint" id="siteNameHint">
                        显示在登录页、工作台品牌区和公开页页脚，最多 80 个字符。
                      </div>
                      {errors.site_name ? (
                        <div className="rb-sitecfg-error" id="siteNameError" role="alert">
                          <Icon name="alert-circle" size={13} />
                          <span>{errors.site_name}</span>
                        </div>
                      ) : null}
                    </div>
                    <div className="rb-sitecfg-field" id="siteLogoField">
                      <div className="rb-sitecfg-label">
                        <span className="rb-sitecfg-labelText">站点 Logo</span>
                      </div>
                      <div className="rb-sitecfg-logoRow">
                        <div className="rb-sitecfg-logoPreview" id="psSiteCfgLogoPreview">
                          {logoPreview ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={logoPreview} alt="当前 Logo 预览" width={56} height={56} />
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={DEFAULT_SITE_LOGO_URL}
                              alt="当前 Logo 预览"
                              width={56}
                              height={56}
                            />
                          )}
                        </div>
                        <div className="rb-sitecfg-logoActions">
                          <input
                            ref={logoInputRef}
                            id="siteLogoFile"
                            className="rb-sitecfg-file"
                            type="file"
                            accept={SITE_ASSET_ACCEPT}
                            onChange={(event) => void handleAssetSelected('logo', event)}
                          />
                          <button
                            type="button"
                            className="rb-sitecfg-btn"
                            disabled={busy !== null}
                            onClick={() => logoInputRef.current?.click()}
                          >
                            <Icon name="upload" size={14} />
                            上传新 Logo
                          </button>
                        </div>
                      </div>
                      <div className="rb-sitecfg-hint rb-sitecfg-logoHint" id="psSiteCfgLogoHint">
                        PNG / JPG / WebP / SVG，≤ 2MB；位图 32–2000 px，SVG 需为安全静态图形。
                      </div>
                      {noticeMarkup('logo', 'psSiteCfgUploadNotice')}
                    </div>
                    <div className="rb-sitecfg-field" id="siteFaviconField">
                      <div className="rb-sitecfg-label">
                        <span className="rb-sitecfg-labelText">浏览器图标</span>
                      </div>
                      <div className="rb-sitecfg-logoRow">
                        <div
                          className="rb-sitecfg-logoPreview rb-sitecfg-logoPreview--favicon"
                          id="psSiteCfgFaviconPreview"
                        >
                          {faviconPreview ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={faviconPreview}
                              alt="当前浏览器图标预览"
                              width={32}
                              height={32}
                            />
                          ) : (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={DEFAULT_SITE_FAVICON_URL}
                              alt="当前浏览器图标预览"
                              width={32}
                              height={32}
                            />
                          )}
                        </div>
                        <div className="rb-sitecfg-logoActions">
                          <input
                            ref={faviconInputRef}
                            id="siteFaviconFile"
                            className="rb-sitecfg-file"
                            type="file"
                            accept={SITE_ASSET_ACCEPT}
                            onChange={(event) => void handleAssetSelected('favicon', event)}
                          />
                          <button
                            type="button"
                            className="rb-sitecfg-btn"
                            disabled={busy !== null}
                            onClick={() => faviconInputRef.current?.click()}
                          >
                            <Icon name="upload" size={14} />
                            上传图标
                          </button>
                        </div>
                      </div>
                      <div
                        className="rb-sitecfg-hint rb-sitecfg-logoHint"
                        id="psSiteCfgFaviconHint"
                      >
                        显示在浏览器标签与收藏夹，建议使用正方形图形；未更换时沿用默认图标。
                      </div>
                      {noticeMarkup('favicon', 'psSiteCfgFaviconNotice')}
                    </div>
                  </section>
                  <section className="rb-sitecfg-card" aria-labelledby="siteCfgComplianceTitle">
                    <div className="rb-sitecfg-cardhead">
                      <h2 id="siteCfgComplianceTitle">备案信息</h2>
                      <p>备案号会展示在登录页页脚与关于页。</p>
                    </div>
                    <div className="rb-sitecfg-field">
                      <label className="rb-sitecfg-label" htmlFor="icpNumber">
                        <span className="rb-sitecfg-labelText">ICP 备案号</span>
                      </label>
                      <input
                        id="icpNumber"
                        name="icp_number"
                        className={fieldClass('icp_number')}
                        value={draft.icp_number}
                        maxLength={SITE_CONFIG_LIMITS.icpNumber}
                        autoComplete="off"
                        placeholder="例如：粤ICP备xxxxxxxx号-1"
                        aria-invalid={errors.icp_number ? true : undefined}
                        aria-describedby={describedBy('icp_number', 'icpNumber')}
                        onChange={(event) => updateField('icp_number', event.target.value)}
                      />
                      <div className="rb-sitecfg-hint" id="icpNumberHint">
                        留空时不展示备案项；填写后链接至工信部备案系统。
                      </div>
                      {errors.icp_number ? (
                        <div className="rb-sitecfg-error" id="icpNumberError" role="alert">
                          <Icon name="alert-circle" size={13} />
                          <span>{errors.icp_number}</span>
                        </div>
                      ) : null}
                    </div>
                  </section>
                </div>
              </div>
            </div>
            <div className="rb-sitecfg-savebar">
              <div className="rb-sitecfg-savein">
                <span
                  className={`rb-sitecfg-status${dirtyCount > 0 ? ' dirty' : ''}`}
                  id="psAdminSaveStatus"
                  role="status"
                  aria-live="polite"
                >
                  {dirtyCount > 0 ? `已更改 ${dirtyCount} 项` : '配置已保存'}
                </span>
                <div className="rb-sitecfg-saveacts">
                  <button
                    type="button"
                    className="rb-sitecfg-btn"
                    id="psAdminResetBtn"
                    disabled={dirtyCount === 0 || busy !== null}
                    onClick={handleReset}
                  >
                    还原
                  </button>
                  <button
                    type="submit"
                    className="rb-sitecfg-btn rb-sitecfg-btn--primary"
                    id="psAdminSaveBtn"
                    disabled={dirtyCount === 0 || busy !== null}
                  >
                    保存配置
                  </button>
                </div>
              </div>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
