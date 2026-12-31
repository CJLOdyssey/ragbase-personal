'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SettingsIcon } from '@/components/settings/settings_icons';
import { SettingsV7Shell } from '@/components/settings/settings_v7_shell';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  SETTINGS_FONT_SIZE_MAX,
  SETTINGS_FONT_SIZE_MIN,
  SETTINGS_LANGUAGE_OPTIONS,
  SETTINGS_THEME_OPTIONS,
  filterSettingsTimezones,
  parseSettingsPreferences,
  resolveSettingsTheme,
  timezoneName,
  toSettingsSendModeApi,
  toSettingsSendModeUi,
  type SettingsPreferencesDto,
  type SettingsPreferencesPatch,
  type SettingsSendModeUi,
  type SettingsTheme,
} from '@/lib/ui/settings_v7';
import {
  settingsText,
  type SettingsLanguage,
  type SettingsTextKey,
} from '@/lib/ui/settings_v7_text';

export interface SettingsPreferencesClientProps {
  initialSettings: SettingsPreferencesDto;
}

type Translator = (key: SettingsTextKey) => string;

const SEND_MODE_OPTIONS: readonly {
  value: SettingsSendModeUi;
  labelKey: 'sendModeEnter' | 'sendModeCtrlEnter';
  shortKey: 'sendModeEnterShort' | 'sendModeCtrlEnterShort';
}[] = [
  { value: 'enter', labelKey: 'sendModeEnter', shortKey: 'sendModeEnterShort' },
  { value: 'ctrlEnter', labelKey: 'sendModeCtrlEnter', shortKey: 'sendModeCtrlEnterShort' },
];

function systemPrefersDark(): boolean {
  return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

/** Applies the prototype theme preview to the document root and remembers it for auth pages. */
function applySettingsTheme(theme: SettingsTheme): void {
  const resolved = resolveSettingsTheme(theme, systemPrefersDark());
  document.documentElement.dataset.theme = resolved;
  try {
    window.localStorage.setItem('ragbase.theme', resolved);
  } catch {
    // Storage may be unavailable in private mode; the theme still applies for this view.
  }
}

function applySettingsFontSize(fontSize: number): void {
  document.documentElement.style.setProperty('--fs', `${fontSize}px`);
}

/** Preferences page backed by `/api/v1/settings/general`; changes persist through a serialized queue. */
export function SettingsPreferencesClient({ initialSettings }: SettingsPreferencesClientProps) {
  const initial = useMemo(() => parseSettingsPreferences(initialSettings), [initialSettings]);
  const [prefs, setPrefs] = useState<SettingsPreferencesDto>(initial);
  const [tzOpen, setTzOpen] = useState(false);
  const [tzQuery, setTzQuery] = useState('');
  const prefsRef = useRef(initial);
  const savedRef = useRef(initial);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const mutationSeqRef = useRef(0);
  const tzSearchRef = useRef<HTMLInputElement>(null);
  const tzContainerRef = useRef<HTMLDivElement>(null);
  const language = prefs.language;
  const tr = useMemo<Translator>(() => (key) => settingsText(language, key), [language]);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    applySettingsTheme(prefsRef.current.theme);
    applySettingsFontSize(prefsRef.current.font_size);
  }, []);

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => {
      if (prefsRef.current.theme === 'system') {
        applySettingsTheme('system');
      }
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (!tzOpen) {
      return;
    }
    const timer = setTimeout(() => tzSearchRef.current?.focus({ preventScroll: true }), 30);
    const onDocumentClick = (event: MouseEvent) => {
      if (tzContainerRef.current && !tzContainerRef.current.contains(event.target as Node)) {
        setTzOpen(false);
        setTzQuery('');
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setTzOpen(false);
        setTzQuery('');
      }
    };
    document.addEventListener('click', onDocumentClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('click', onDocumentClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [tzOpen]);

  const enqueueSave = useCallback((patch: SettingsPreferencesPatch, seq: number): Promise<void> => {
    const task = queueRef.current.then(async () => {
      try {
        const payload = await apiRequest<unknown>('/api/v1/settings/general', {
          method: 'PATCH',
          body: patch,
        });
        savedRef.current = parseSettingsPreferences(payload);
      } catch (error) {
        if (seq === mutationSeqRef.current) {
          const revert = savedRef.current;
          prefsRef.current = revert;
          setPrefs(revert);
          applySettingsTheme(revert.theme);
          applySettingsFontSize(revert.font_size);
        }
        throw error;
      }
    });
    queueRef.current = task.catch(() => undefined);
    return task;
  }, []);

  const commit = useCallback(
    (patch: SettingsPreferencesPatch, nextPrefs: SettingsPreferencesDto) => {
      prefsRef.current = nextPrefs;
      setPrefs(nextPrefs);
      if (patch.theme !== undefined) applySettingsTheme(nextPrefs.theme);
      if (patch.font_size !== undefined) applySettingsFontSize(nextPrefs.font_size);
      const seq = (mutationSeqRef.current += 1);
      void enqueueSave(patch, seq).catch(() => undefined);
    },
    [enqueueSave],
  );

  const setTheme = useCallback(
    (theme: SettingsTheme) => {
      const next = { ...prefsRef.current, theme };
      commit({ theme }, next);
    },
    [commit],
  );

  const setFontSize = useCallback(
    (value: number) => {
      const n = Math.max(
        SETTINGS_FONT_SIZE_MIN,
        Math.min(SETTINGS_FONT_SIZE_MAX, Math.trunc(value)),
      );
      const next = { ...prefsRef.current, font_size: n };
      if (next.font_size === prefsRef.current.font_size) return;
      commit({ font_size: n }, next);
    },
    [commit],
  );

  const setSendMode = useCallback(
    (mode: SettingsSendModeUi) => {
      const apiMode = toSettingsSendModeApi(mode);
      const next = { ...prefsRef.current, send_mode: apiMode };
      if (next.send_mode === prefsRef.current.send_mode) return;
      commit({ send_mode: apiMode }, next);
    },
    [commit],
  );

  const setLanguage = useCallback(
    (value: string) => {
      if (!SETTINGS_LANGUAGE_OPTIONS.some((option) => option.value === value)) return;
      const languageValue = value as SettingsLanguage;
      const next = { ...prefsRef.current, language: languageValue };
      setTzOpen(false);
      setTzQuery('');
      if (next.language === prefsRef.current.language) return;
      commit({ language: languageValue }, next);
    },
    [commit],
  );

  const setTimezone = useCallback(
    (value: string) => {
      const next = { ...prefsRef.current, timezone: value };
      setTzOpen(false);
      setTzQuery('');
      if (next.timezone === prefsRef.current.timezone) return;
      commit({ timezone: value }, next);
    },
    [commit],
  );

  const handleSave = useCallback(async (): Promise<string | null> => {
    const seq = (mutationSeqRef.current += 1);
    const current = prefsRef.current;
    try {
      await enqueueSave(
        {
          theme: current.theme,
          font_size: current.font_size,
          send_mode: current.send_mode,
          language: current.language,
          timezone: current.timezone,
        },
        seq,
      );
      return null;
    } catch (error) {
      return getApiErrorMessage(error, '保存失败，请稍后重试');
    }
  }, [enqueueSave]);

  const themeOptions = SETTINGS_THEME_OPTIONS.map((option) => ({
    ...option,
    label: tr(option.labelKey),
  }));
  const timezoneResults = filterSettingsTimezones(tzQuery);
  const activeSendMode = toSettingsSendModeUi(prefs.send_mode);

  return (
    <SettingsV7Shell section="preferences" language={language} onSave={handleSave}>
      <div className="page-head">
        <h1>{tr('prefsTitle')}</h1>
        <p className="page-desc">{tr('prefsDesc')}</p>
      </div>
      <section className="settings-section">
        <div className="section-card">
          <div className="section-head">
            <h2>{tr('prefGeneral')}</h2>
            <p>{tr('prefGeneralDesc')}</p>
          </div>
          <div className="theme-block-head">
            <div>
              <div className="row-title">{tr('themeLabel')}</div>
              <div className="row-desc">{tr('themeHint')}</div>
            </div>
          </div>
          <div className="theme-grid" role="radiogroup" aria-label={tr('themeLabel')}>
            {themeOptions.map((option) => {
              const active = prefs.theme === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  className={`theme-option${active ? ' is-active' : ''}`}
                  role="radio"
                  aria-checked={active}
                  onClick={() => setTheme(option.value)}
                >
                  <span className={`theme-preview tp-${option.value}`}>
                    <span className="tp-side" />
                    <span className="tp-main">
                      <i />
                      <i />
                      <i />
                    </span>
                  </span>
                  <span className="theme-label">
                    {option.label}
                    {active ? <SettingsIcon name="check" size={14} /> : null}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="settings-row">
            <div className="row-copy">
              <div className="row-title">{tr('fontSize')}</div>
              <div className="row-desc">{tr('fontSizeHint')}</div>
            </div>
            <div className="row-control">
              <div className="range-control">
                <span className="range-mark">A</span>
                <input
                  type="range"
                  id="prefFontSize"
                  min={SETTINGS_FONT_SIZE_MIN}
                  max={SETTINGS_FONT_SIZE_MAX}
                  step={1}
                  value={prefs.font_size}
                  aria-label={tr('fontSize')}
                  onChange={(event) => setFontSize(Number(event.target.value))}
                />
                <span className="range-mark lg">A</span>
                <output className="range-value" id="fontSizeValue">
                  {prefs.font_size} px
                </output>
              </div>
            </div>
          </div>
          <div className="settings-row">
            <div className="row-copy">
              <div className="row-title">{tr('sendMode')}</div>
              <div className="row-desc">{tr('sendModeHint')}</div>
            </div>
            <div className="row-control">
              <div className="segmented" role="radiogroup" aria-label={tr('sendMode')}>
                {SEND_MODE_OPTIONS.map((option) => {
                  const active = activeSendMode === option.value;
                  const full = tr(option.labelKey);
                  return (
                    <button
                      key={option.value}
                      type="button"
                      className={active ? 'is-active' : ''}
                      role="radio"
                      aria-checked={active}
                      aria-label={full}
                      onClick={() => setSendMode(option.value)}
                    >
                      <span className="seg-full">{full}</span>
                      <span className="seg-compact">{tr(option.shortKey)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </section>
      <section className="settings-section">
        <div className="section-card">
          <div className="section-head">
            <h2>{tr('prefLanguageRegion')}</h2>
            <p>{tr('prefLanguageRegionDesc')}</p>
          </div>
          <div className="settings-row">
            <div className="row-copy">
              <div className="row-title">{tr('displayLanguage')}</div>
              <div className="row-desc">{tr('languageHint')}</div>
            </div>
            <div className="row-control">
              <select
                className="control"
                id="prefLanguage"
                aria-label={tr('displayLanguage')}
                value={prefs.language}
                onChange={(event) => setLanguage(event.target.value)}
              >
                {SETTINGS_LANGUAGE_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="settings-row tz-select" id="tzSelect" ref={tzContainerRef}>
            <div className="row-copy">
              <div className="row-title" id="tzLabel">
                {tr('timezone')}
              </div>
              <div className="row-desc">{tr('timezoneHint')}</div>
            </div>
            <div className="row-control">
              <button
                type="button"
                className="control tz-trigger"
                aria-haspopup="listbox"
                aria-expanded={tzOpen}
                aria-labelledby="tzLabel"
                onClick={(event) => {
                  event.stopPropagation();
                  setTzOpen((current) => !current);
                  setTzQuery('');
                }}
              >
                <span className="tz-value">
                  {prefs.timezone ? timezoneName(prefs.timezone) : tr('selectPlaceholder')}
                </span>
                <span className="chev">
                  <SettingsIcon name="chevron" size={15} />
                </span>
              </button>
              {tzOpen ? (
                <div className="tz-popover" onClick={(event) => event.stopPropagation()}>
                  <div className="tz-search">
                    <SettingsIcon name="search" size={15} />
                    <input
                      ref={tzSearchRef}
                      id="tzSearch"
                      type="text"
                      value={tzQuery}
                      placeholder={tr('tzSearchPlaceholder')}
                      aria-label={tr('tzSearchPlaceholder')}
                      autoComplete="off"
                      onChange={(event) => setTzQuery(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') {
                          setTzOpen(false);
                          setTzQuery('');
                        }
                      }}
                    />
                  </div>
                  <div className="tz-list" id="tzList" role="listbox">
                    {timezoneResults.length === 0 ? (
                      <div className="tz-empty">{tr('tzNoResults')}</div>
                    ) : (
                      timezoneResults.map((item) => {
                        const selected = item.value === prefs.timezone;
                        return (
                          <button
                            key={item.value}
                            type="button"
                            className={`tz-option${selected ? ' is-selected' : ''}`}
                            role="option"
                            aria-selected={selected}
                            onClick={() => setTimezone(item.value)}
                          >
                            <span>{item.name}</span>
                            {selected ? (
                              <span className="check">
                                <SettingsIcon name="check" size={13} />
                              </span>
                            ) : null}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </section>
    </SettingsV7Shell>
  );
}
