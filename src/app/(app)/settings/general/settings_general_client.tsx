'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from '@/components/icons';
import { useToast } from '@/components/ui/toast';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  buildGeneralSettingsPatch,
  countDirtyGeneralSettings,
  detectMacPlatform,
  formatSettingsDirtyText,
  nextTheme,
  parseGeneralSettings,
  sendModeButtonLabel,
} from '@/lib/ui/settings_general';
import type { GeneralSettings } from '@/lib/ui/settings_general';

function subscribePlatform(): () => void {
  return () => {};
}

function readIsMacPlatform(): boolean {
  const legacyPlatform = navigator.platform || '';
  const userAgentPlatform = (navigator as Navigator & { userAgentData?: { platform?: string } })
    .userAgentData?.platform;
  return detectMacPlatform(`${userAgentPlatform ?? ''} ${legacyPlatform}`);
}

function readServerMacPlatform(): boolean {
  return false;
}

export interface SettingsGeneralClientProps {
  initialSettings: GeneralSettings;
  memoryCount: number;
  trashCount: number;
}

/** General preference form backed by `/api/v1/settings/general` with live theme preview. */
export function SettingsGeneralClient({
  initialSettings,
  memoryCount,
  trashCount,
}: SettingsGeneralClientProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [saved, setSaved] = useState<GeneralSettings>(initialSettings);
  const [draft, setDraft] = useState<GeneralSettings>(initialSettings);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isMac = useSyncExternalStore(subscribePlatform, readIsMacPlatform, readServerMacPlatform);
  const savedRef = useRef(saved);
  const savingRef = useRef(false);
  const aliveRef = useRef(true);

  const dirtyCount = countDirtyGeneralSettings(saved, draft);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      // Leaving with an unsaved preview must not leak the draft theme to other pages.
      document.documentElement.dataset.theme = savedRef.current.theme;
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = draft.theme;
  }, [draft.theme]);

  function updateDraft(patch: Partial<GeneralSettings>) {
    if (savingRef.current) return;
    setDraft((current) => ({ ...current, ...patch }));
    setErrorMessage(null);
  }

  function discardDraft() {
    if (savingRef.current) return;
    setDraft(savedRef.current);
    setSaving(false);
    setErrorMessage(null);
    showToast('已还原未保存的更改', 'info');
  }

  async function saveSettings() {
    if (savingRef.current) return;
    const changedPatch = buildGeneralSettingsPatch(savedRef.current, draft);
    const patch = Object.keys(changedPatch).length > 0 ? changedPatch : draft;
    savingRef.current = true;
    setSaving(true);
    setErrorMessage(null);
    try {
      const payload = await apiRequest<unknown>('/api/v1/settings/general', {
        method: 'PATCH',
        body: patch,
      });
      const nextSaved = parseGeneralSettings(payload);
      savedRef.current = nextSaved;
      if (!aliveRef.current) return;
      setSaved(nextSaved);
      setDraft(nextSaved);
      setSaving(false);
      savingRef.current = false;
      showToast('设置已保存并生效', 'success');
      router.refresh();
    } catch (caught) {
      savingRef.current = false;
      if (!aliveRef.current) return;
      setSaving(false);
      // 保存失败由底部常驻错误区承载；不再叠加自动消失的 Toast。
      setErrorMessage(getApiErrorMessage(caught, '保存失败，请稍后重试'));
    }
  }

  const statusText = saving ? '正在保存…' : formatSettingsDirtyText(dirtyCount);
  const themeToggleLabel = draft.theme === 'light' ? '切换到深色主题' : '切换到浅色主题';

  return (
    <div className="page-shell fg-ai-page-shell">
      <div className="page-shell__panel">
        <div className="page rag-settings-page">
          <div className="rag-settings-top">
            <div className="rag-settings-topin">
              <div className="rag-settings-avatar" aria-hidden="true">
                <Icon name="settings" size={20} />
              </div>
              <div className="rag-settings-titletxt">
                <h1>设置</h1>
                <p>管理界面偏好、长期记忆与本地数据</p>
              </div>
              <button
                type="button"
                className="rag-settings-theme"
                aria-label={themeToggleLabel}
                title={themeToggleLabel}
                aria-pressed={draft.theme === 'dark'}
                disabled={saving}
                onClick={() => updateDraft({ theme: nextTheme(draft.theme) })}
              >
                <Icon name={draft.theme === 'light' ? 'moon' : 'sun'} size={16} />
              </button>
            </div>
          </div>

          <div className="rag-settings-scroll">
            <div className="rag-settings-wrap">
              <div className="rag-settings-layout">
                <aside className="rag-settings-nav" aria-label="设置分区">
                  <div className="rag-settings-navgroup">
                    <div className="rag-settings-navlabel">偏好</div>
                    <Link
                      className="rag-settings-navitem on"
                      href="/settings/general"
                      aria-current="page"
                    >
                      <Icon name="sliders" size={16} />
                      <span className="rag-settings-navtext">
                        <span className="rag-settings-navlong">通用</span>
                        <span className="rag-settings-navshort">通用</span>
                      </span>
                    </Link>
                    <Link className="rag-settings-navitem" href="/settings/memory">
                      <Icon name="brain" size={16} />
                      <span className="rag-settings-navtext">
                        <span className="rag-settings-navlong">长期记忆</span>
                        <span className="rag-settings-navshort">长期记忆</span>
                      </span>
                      {memoryCount > 0 ? (
                        <span className="rag-settings-navbadge">{memoryCount}</span>
                      ) : null}
                    </Link>
                  </div>
                  <div className="rag-settings-navgroup">
                    <div className="rag-settings-navlabel">数据</div>
                    <Link className="rag-settings-navitem" href="/settings/data">
                      <Icon name="database" size={16} />
                      <span className="rag-settings-navtext">
                        <span className="rag-settings-navlong">数据与回收站</span>
                        <span className="rag-settings-navshort">回收站</span>
                      </span>
                      {trashCount > 0 ? (
                        <span className="rag-settings-navbadge">{trashCount}</span>
                      ) : null}
                    </Link>
                  </div>
                </aside>

                <main className="rag-settings-main">
                  <div className="rag-settings-head">
                    <div>
                      <div className="rag-settings-eyebrow">个人偏好</div>
                      <h2>通用</h2>
                      <p>调整消息发送方式与动态效果。</p>
                    </div>
                  </div>
                  <div className="rag-settings-card">
                    <div className="rag-settings-row rag-settings-row-stack-sm">
                      <div className="rag-settings-rowtext">
                        <div className="rag-settings-label">发送方式</div>
                        <div className="rag-settings-desc">
                          选择按下哪个快捷键发送消息，Shift + Enter 始终换行
                        </div>
                      </div>
                      <div className="rag-settings-rowctrl">
                        <div className="rag-settings-seg" role="group" aria-label="发送方式">
                          <button
                            type="button"
                            className={draft.send_mode === 'enter' ? 'on' : ''}
                            aria-pressed={draft.send_mode === 'enter'}
                            disabled={saving}
                            onClick={() => updateDraft({ send_mode: 'enter' })}
                          >
                            {sendModeButtonLabel('enter', isMac)}
                          </button>
                          <button
                            type="button"
                            className={draft.send_mode === 'ctrl_enter' ? 'on' : ''}
                            aria-pressed={draft.send_mode === 'ctrl_enter'}
                            title="Windows / Linux 为 Ctrl + Enter，macOS 为 ⌘ + Enter"
                            disabled={saving}
                            onClick={() => updateDraft({ send_mode: 'ctrl_enter' })}
                          >
                            {sendModeButtonLabel('ctrl_enter', isMac)}
                          </button>
                        </div>
                      </div>
                    </div>
                    <div className="rag-settings-row">
                      <div className="rag-settings-rowtext">
                        <div className="rag-settings-label">登录密码</div>
                        <div className="rag-settings-desc">
                          修改当前账号的登录密码，修改成功后需重新登录
                        </div>
                      </div>
                      <div className="rag-settings-rowctrl">
                        <Link className="btn" href="/forgot?from=settings">
                          修改登录密码
                        </Link>
                      </div>
                    </div>
                    <div className="rag-settings-row">
                      <div className="rag-settings-rowtext">
                        <div className="rag-settings-label">减少动态效果</div>
                        <div className="rag-settings-desc">关闭过渡与动画，降低视觉干扰</div>
                      </div>
                      <div className="rag-settings-rowctrl">
                        <button
                          type="button"
                          className={`rag-settings-switch${draft.reduce_motion ? ' on' : ''}`}
                          role="switch"
                          aria-checked={draft.reduce_motion}
                          aria-label="减少动态效果"
                          disabled={saving}
                          onClick={() => updateDraft({ reduce_motion: !draft.reduce_motion })}
                        >
                          <span />
                        </button>
                      </div>
                    </div>
                  </div>
                </main>
              </div>
            </div>

            <div className="rag-settings-savebar">
              <div className="rag-settings-savein">
                <span
                  className={`rag-settings-dirty${dirtyCount > 0 && !saving ? ' dirty' : ''}`}
                  aria-live="polite"
                >
                  {statusText}
                </span>
                {errorMessage ? (
                  <span className="rag-settings-save-error" role="alert" aria-live="assertive">
                    {errorMessage}
                  </span>
                ) : null}
                <div className="rag-settings-saveacts">
                  <button type="button" className="btn" disabled={saving} onClick={discardDraft}>
                    还原
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={saving}
                    onClick={() => void saveSettings()}
                  >
                    {saving ? '保存中…' : '保存设置'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
