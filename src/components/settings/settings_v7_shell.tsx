'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { SettingsIcon } from './settings_icons';
import {
  settingsText,
  type SettingsLanguage,
  type SettingsTextKey,
} from '@/lib/ui/settings_v7_text';
import './settings_v7.css';

export type SettingsSection = 'account' | 'preferences' | 'data';

const NAV_ITEMS: readonly {
  id: SettingsSection;
  labelKey: 'navAccount' | 'navPreferences' | 'navData';
  icon: string;
}[] = [
  { id: 'account', labelKey: 'navAccount', icon: 'user' },
  { id: 'preferences', labelKey: 'navPreferences', icon: 'sliders' },
  { id: 'data', labelKey: 'navData', icon: 'database' },
];

const TOAST_DURATION_MS = 2200;

interface SettingsToastContextValue {
  showToast: (message: string) => void;
}

const SettingsToastContext = createContext<SettingsToastContextValue | null>(null);

/** Returns the toast helper provided by the settings shell. */
export function useSettingsToast(): SettingsToastContextValue {
  const value = useContext(SettingsToastContext);
  if (!value) {
    throw new Error('useSettingsToast must be used inside SettingsV7Shell');
  }
  return value;
}

export interface SettingsV7ShellProps {
  section: SettingsSection;
  language: SettingsLanguage;
  /** Persists the page's current values through the real API; resolves to an error message or null. */
  onSave: () => Promise<string | null>;
  /** Root-level modal/overlay content rendered next to the shell (prototype `modalRoot`). */
  overlay?: ReactNode;
  children: ReactNode;
}

/**
 * Settings center v7 shell: desktop independent window (sidebar + close button),
 * mobile embedded tabs + fixed bottom save bar; localized copy follows the saved language.
 */
export function SettingsV7Shell({
  section,
  language,
  onSave,
  overlay,
  children,
}: SettingsV7ShellProps) {
  const router = useRouter();
  const tr = useCallback((key: SettingsTextKey) => settingsText(language, key), [language]);
  const [saving, setSaving] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [toastVisible, setToastVisible] = useState(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savingRef = useRef(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = useCallback((message: string) => {
    setToastMessage(message);
    setToastVisible(true);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setToastVisible(false);
    }, TOAST_DURATION_MS);
  }, []);

  const toastValue = useMemo<SettingsToastContextValue>(() => ({ showToast }), [showToast]);

  const go = useCallback(
    (page: SettingsSection) => {
      if (page === section) {
        return;
      }
      router.push(`/settings/${page}`);
    },
    [router, section],
  );

  const exit = useCallback(() => {
    let target = '/';
    try {
      const stored = window.sessionStorage.getItem('ragbase_personal_from');
      if (
        stored &&
        stored.startsWith('/') &&
        !stored.startsWith('//') &&
        !stored.startsWith('/settings')
      ) {
        target = stored;
      }
      window.sessionStorage.removeItem('ragbase_personal_from');
    } catch {
      target = '/';
    }
    router.push(target);
  }, [router]);

  const handleSave = useCallback(async () => {
    if (savingRef.current) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const errorMessage = await onSave();
      if (errorMessage) {
        showToast(errorMessage);
      } else {
        showToast(tr('settingsSaved'));
      }
    } catch {
      showToast('保存失败，请稍后重试');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [onSave, showToast, tr]);

  const navButtons = NAV_ITEMS.map((item) => {
    const label = tr(item.labelKey);
    const active = item.id === section;
    return { ...item, label, active };
  });

  return (
    <SettingsToastContext.Provider value={toastValue}>
      <div className="rb-settings-v7">
        <div className="settings-shell">
          <aside className="settings-sidebar" aria-label="设置导航">
            <div className="settings-head">
              <h2 className="sidebar-title">{tr('settingsTitle')}</h2>
            </div>
            <nav aria-label="设置页面">
              {navButtons.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item${item.active ? ' is-active' : ''}`}
                  aria-current={item.active ? 'page' : 'false'}
                  aria-label={item.label}
                  title={item.label}
                  onClick={() => go(item.id)}
                >
                  <SettingsIcon name={item.icon} size={18} />
                  <span className="nav-label">{item.label}</span>
                </button>
              ))}
            </nav>
          </aside>
          <button
            type="button"
            className="settings-close"
            title={tr('closeSettings')}
            aria-label={tr('closeSettings')}
            onClick={exit}
          >
            <SettingsIcon name="close" size={16} strokeWidth={2} />
          </button>
          <div className="rb-settings-topbar">
            <div className="rb-settings-tabs" role="tablist" aria-label={tr('settingsTitle')}>
              {navButtons.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  className={`rb-settings-tab${item.active ? ' is-active' : ''}`}
                  id={`settingsTab-${item.id}`}
                  aria-selected={item.active}
                  aria-controls="rbSettingsContent"
                  onClick={() => go(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <main className="settings-main" ref={mainRef}>
            <div className="settings-content" id="rbSettingsContent" role="tabpanel">
              {children}
            </div>
          </main>
          <div className="rb-settings-save-bar">
            <button
              type="button"
              className="rb-settings-save-btn"
              title={tr('save')}
              aria-label={tr('save')}
              disabled={saving}
              aria-busy={saving}
              onClick={() => void handleSave()}
            >
              <SettingsIcon name="save" size={15} strokeWidth={1.9} />
              <span>{tr('save')}</span>
            </button>
          </div>
        </div>
        {overlay}
        <div
          className={`settings-toast${toastVisible ? ' is-show' : ''}`}
          role="status"
          aria-live="polite"
        >
          {toastMessage}
        </div>
      </div>
    </SettingsToastContext.Provider>
  );
}
