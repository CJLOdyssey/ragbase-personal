/* eslint-disable @next/next/no-img-element */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SettingsIcon } from '@/components/settings/settings_icons';
import { SettingsV7Shell, useSettingsToast } from '@/components/settings/settings_v7_shell';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  SETTINGS_AVATAR_OUTPUT_QUALITY,
  SETTINGS_AVATAR_OUTPUT_SIZE,
  parseSettingsAccountProfile,
  validateSettingsAvatarFile,
  validateSettingsDisplayName,
  validateSettingsPasswordForm,
  type SettingsAccountProfile,
} from '@/lib/ui/settings_v7';
import {
  settingsText,
  type SettingsLanguage,
  type SettingsTextKey,
} from '@/lib/ui/settings_v7_text';

export interface SettingsAccountClientProps {
  initialProfile: SettingsAccountProfile;
  language: SettingsLanguage;
}

type Translator = (key: SettingsTextKey) => string;

type ModalState =
  { type: 'name' } | { type: 'password' } | { type: 'avatar' } | { type: 'avatarDelete' } | null;

function avatarInitial(name: string): string {
  return (name || 'R').trim().charAt(0).toUpperCase();
}

/** Center-crops and resizes a picked image to a 256×256 JPEG data URL (prototype avatarResize). */
function resizeAvatarFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('decode'));
      img.onload = () => {
        try {
          const size = SETTINGS_AVATAR_OUTPUT_SIZE;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('canvas'));
            return;
          }
          const side = Math.min(img.width, img.height);
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(
            img,
            (img.width - side) / 2,
            (img.height - side) / 2,
            side,
            side,
            0,
            0,
            size,
            size,
          );
          resolve(canvas.toDataURL('image/jpeg', SETTINGS_AVATAR_OUTPUT_QUALITY));
        } catch (error) {
          reject(error instanceof Error ? error : new Error('resize'));
        }
      };
      img.src = typeof reader.result === 'string' ? reader.result : '';
    };
    reader.readAsDataURL(file);
  });
}

function ModalShell({
  title,
  closeLabel,
  children,
  footer,
  size = 'modal-sm',
  onOverlayClick,
}: {
  title: string;
  closeLabel: string;
  children: ReactNode;
  footer: ReactNode;
  size?: 'modal-xs' | 'modal-sm';
  onOverlayClick: () => void;
}) {
  return (
    <div
      className="modal-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onOverlayClick();
        }
      }}
    >
      <div className={`modal ${size}`} role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div className="modal-head">
          <div>
            <h3 id="modalTitle">{title}</h3>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label={closeLabel}
            onClick={onOverlayClick}
          >
            <SettingsIcon name="close" size={16} />
          </button>
        </div>
        <div className="modal-body">{children}</div>
        <div className="modal-foot">{footer}</div>
      </div>
    </div>
  );
}

export function SettingsAccountClient({ initialProfile, language }: SettingsAccountClientProps) {
  const tr = useMemo<Translator>(() => (key) => settingsText(language, key), [language]);
  const [profile, setProfile] = useState<SettingsAccountProfile>(initialProfile);
  const [modal, setModal] = useState<ModalState>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (modal && modal.type !== 'password') {
        setModal(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [modal]);

  const handleUpdated = useCallback((next: SettingsAccountProfile) => {
    setProfile(parseSettingsAccountProfile(next));
    setModal(null);
  }, []);

  const handleSave = useCallback(async (): Promise<string | null> => {
    try {
      const payload = await apiRequest<unknown>('/api/v1/settings/profile', {
        method: 'PATCH',
        body: { display_name: profile.display_name },
      });
      setProfile(parseSettingsAccountProfile(payload));
      return null;
    } catch (error) {
      return getApiErrorMessage(error, '保存失败，请稍后重试');
    }
  }, [profile.display_name]);

  const overlay = modal ? (
    <>
      {modal.type === 'name' ? (
        <NameModal
          tr={tr}
          profile={profile}
          onClose={() => setModal(null)}
          onUpdated={handleUpdated}
        />
      ) : null}
      {modal.type === 'password' ? (
        <PasswordModal
          tr={tr}
          profile={profile}
          onClose={() => setModal(null)}
          onUpdated={handleUpdated}
        />
      ) : null}
      {modal.type === 'avatar' ? (
        <AvatarModal
          tr={tr}
          profile={profile}
          onClose={() => setModal(null)}
          onRequestDelete={() => setModal({ type: 'avatarDelete' })}
          onUpdated={handleUpdated}
        />
      ) : null}
      {modal.type === 'avatarDelete' ? (
        <AvatarDeleteModal tr={tr} onClose={() => setModal(null)} onUpdated={handleUpdated} />
      ) : null}
    </>
  ) : null;

  return (
    <SettingsV7Shell section="account" language={language} onSave={handleSave} overlay={overlay}>
      <div className="page-head">
        <h1>{tr('accountTitle')}</h1>
        <p className="page-desc">{tr('accountDesc')}</p>
      </div>
      <div className="account-hero">
        <button
          type="button"
          className="avatar-edit"
          aria-label={tr('editAvatar')}
          title={tr('editAvatar')}
          onClick={() => setModal({ type: 'avatar' })}
        >
          <span className="avatar">
            {profile.avatar ? (
              <img src={profile.avatar} alt={profile.display_name} />
            ) : (
              avatarInitial(profile.display_name)
            )}
          </span>
          <span className="avatar-mask">
            <SettingsIcon name="pencil" size={20} />
          </span>
        </button>
        <div className="hero-copy">
          <p className="hero-name">{profile.display_name}</p>
          <p className="hero-email">{profile.email}</p>
        </div>
      </div>
      <div className="account-block">
        <div className="account-block-title">{tr('name')}</div>
        <div className="readonly-row">
          <div className="readonly-box">{profile.display_name}</div>
          <button type="button" className="btn btn-sm" onClick={() => setModal({ type: 'name' })}>
            {tr('edit')}
          </button>
        </div>
      </div>
      <div className="account-block">
        <div className="account-block-title">{tr('email')}</div>
        <div className="readonly-box" aria-readonly="true">
          {profile.email}
        </div>
      </div>
      <div className="account-block account-password-row">
        <div>
          <div className="account-block-title" style={{ marginBottom: 4 }}>
            {tr('password')}
          </div>
          <div className="field-hint">{tr('passwordTip')}</div>
        </div>
        <button type="button" className="btn btn-sm" onClick={() => setModal({ type: 'password' })}>
          {tr(profile.has_password ? 'resetPassword' : 'setPassword')}
        </button>
      </div>
    </SettingsV7Shell>
  );
}

function NameModal({
  tr,
  profile,
  onClose,
  onUpdated,
}: {
  tr: Translator;
  profile: SettingsAccountProfile;
  onClose: () => void;
  onUpdated: (profile: SettingsAccountProfile) => void;
}) {
  const [draft, setDraft] = useState(profile.display_name);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 30);
    return () => clearTimeout(timer);
  }, []);

  async function save() {
    if (savingRef.current) return;
    const invalid = validateSettingsDisplayName(draft);
    if (invalid) {
      setError(tr(invalid));
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const payload = await apiRequest<unknown>('/api/v1/settings/profile', {
        method: 'PATCH',
        body: { display_name: draft.trim() },
      });
      onUpdated(parseSettingsAccountProfile(payload));
    } catch (caught) {
      setError(getApiErrorMessage(caught, '保存失败，请稍后重试'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <ModalShell
      title={tr('editName')}
      closeLabel={tr('close')}
      onOverlayClick={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {tr('cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {tr('save')}
          </button>
        </>
      }
    >
      <div className="field">
        <label className="field-label" htmlFor="accountNameInput">
          {tr('name')}
        </label>
        <input
          ref={inputRef}
          className="control"
          id="accountNameInput"
          type="text"
          autoComplete="name"
          maxLength={40}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setError('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void save();
          }}
        />
      </div>
      <div className="modal-error" id="nameError" role="alert">
        {error}
      </div>
    </ModalShell>
  );
}

function PasswordField({
  id,
  label,
  autoComplete,
  value,
  onChange,
  tr,
}: {
  id: string;
  label: string;
  autoComplete: string;
  value: string;
  onChange: (value: string) => void;
  tr: Translator;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      <div className="password-wrap">
        <input
          className="control"
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          className="pw-toggle"
          aria-label={tr(visible ? 'hidePassword' : 'showPassword')}
          title={tr(visible ? 'hidePassword' : 'showPassword')}
          onClick={() => setVisible((current) => !current)}
        >
          <SettingsIcon name={visible ? 'eyeOff' : 'eye'} size={15} />
        </button>
      </div>
    </div>
  );
}

function PasswordModal({
  tr,
  profile,
  onClose,
  onUpdated,
}: {
  tr: Translator;
  profile: SettingsAccountProfile;
  onClose: () => void;
  onUpdated: (profile: SettingsAccountProfile) => void;
}) {
  const { showToast } = useSettingsToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const isSet = profile.has_password;

  useEffect(() => {
    const timer = setTimeout(() => {
      document.getElementById(isSet ? 'pwCurrent' : 'pwNew')?.focus({ preventScroll: true });
    }, 30);
    return () => clearTimeout(timer);
  }, [isSet]);

  async function save() {
    if (savingRef.current) return;
    const invalid = validateSettingsPasswordForm({
      hasPassword: isSet,
      current,
      next,
      confirm,
      email: profile.email,
      messages: {
        passwordRequiredCurrent: tr('passwordRequiredCurrent'),
        passwordEmpty: tr('passwordEmpty'),
        passwordNotEqual: tr('passwordNotEqual'),
      },
    });
    if (invalid) {
      setError(invalid);
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      await apiRequest<{ has_password?: boolean }>('/api/v1/auth/password', {
        method: 'POST',
        body: {
          ...(isSet ? { current_password: current } : {}),
          new_password: next,
        },
      });
      showToast(tr('passwordModified'));
      onUpdated({ ...profile, has_password: true });
    } catch (caught) {
      setError(getApiErrorMessage(caught, '保存失败，请稍后重试'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div className="modal-head">
          <div>
            <h3 id="modalTitle">{tr(isSet ? 'resetPassword' : 'setPassword')}</h3>
          </div>
          <button type="button" className="icon-btn" aria-label={tr('close')} onClick={onClose}>
            <SettingsIcon name="close" size={16} />
          </button>
        </div>
        <div className="modal-body">
          {isSet ? (
            <PasswordField
              id="pwCurrent"
              label={tr('currentPassword')}
              autoComplete="current-password"
              value={current}
              onChange={(value) => {
                setCurrent(value);
                setError('');
              }}
              tr={tr}
            />
          ) : null}
          <PasswordField
            id="pwNew"
            label={tr(isSet ? 'newPassword' : 'password')}
            autoComplete="new-password"
            value={next}
            onChange={(value) => {
              setNext(value);
              setError('');
            }}
            tr={tr}
          />
          <PasswordField
            id="pwConfirm"
            label={tr('confirmPassword')}
            autoComplete="new-password"
            value={confirm}
            onChange={(value) => {
              setConfirm(value);
              setError('');
            }}
            tr={tr}
          />
          <div className="modal-error" id="passwordError" role="alert">
            {error}
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {tr('cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={saving}
            onClick={() => void save()}
          >
            {tr(isSet ? 'resetPassword' : 'save')}
          </button>
        </div>
      </div>
    </div>
  );
}

function AvatarModal({
  tr,
  profile,
  onClose,
  onRequestDelete,
  onUpdated,
}: {
  tr: Translator;
  profile: SettingsAccountProfile;
  onClose: () => void;
  onRequestDelete: () => void;
  onUpdated: (profile: SettingsAccountProfile) => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);

  async function pickFile(file: File | null | undefined) {
    if (!file) return;
    const invalid = validateSettingsAvatarFile(file);
    if (invalid) {
      setError(tr(invalid));
      return;
    }
    try {
      const dataUrl = await resizeAvatarFile(file);
      setError('');
      setPending(dataUrl);
    } catch {
      setError(tr('avatarError'));
    }
  }

  async function save() {
    if (savingRef.current || !pending) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const payload = await apiRequest<unknown>('/api/v1/settings/profile', {
        method: 'PATCH',
        body: { avatar: pending },
      });
      onUpdated(parseSettingsAccountProfile(payload));
    } catch (caught) {
      setError(getApiErrorMessage(caught, '保存失败，请稍后重试'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <div
      className="modal-overlay"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="modal modal-xs" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
        <div className="modal-head">
          <h3 id="modalTitle">{tr('editAvatar')}</h3>
          <button type="button" className="icon-btn" aria-label={tr('close')} onClick={onClose}>
            <SettingsIcon name="close" size={16} />
          </button>
        </div>
        <div className="modal-body tight">
          <div className="avatar-picker-box">
            <div className="avatar-picker-circle">
              {pending ? (
                <img src={pending} alt="" />
              ) : profile.avatar ? (
                <img src={profile.avatar} alt={profile.display_name} />
              ) : (
                avatarInitial(profile.display_name)
              )}
            </div>
            <input
              ref={inputRef}
              type="file"
              className="visually-hidden-file"
              accept="image/png,image/jpeg,image/webp"
              aria-hidden="true"
              tabIndex={-1}
              onChange={(event) => {
                const input = event.currentTarget;
                const file = input.files?.[0] ?? null;
                void pickFile(file).finally(() => {
                  input.value = '';
                });
              }}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => inputRef.current?.click()}
            >
              <SettingsIcon name="image" size={14} />
              {tr('chooseImage')}
            </button>
            <span className="field-hint">{tr('avatarHint')}</span>
          </div>
          <div className="modal-error" id="avatarError" role="alert">
            {error}
          </div>
        </div>
        <div className="modal-foot split">
          <div>
            {profile.avatar ? (
              <button
                type="button"
                className="btn btn-danger-text btn-sm"
                onClick={onRequestDelete}
              >
                {tr('delete')}
              </button>
            ) : null}
          </div>
          <div className="right">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>
              {tr('cancel')}
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!pending || saving}
              onClick={() => void save()}
            >
              {tr('confirm')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function AvatarDeleteModal({
  tr,
  onClose,
  onUpdated,
}: {
  tr: Translator;
  onClose: () => void;
  onUpdated: (profile: SettingsAccountProfile) => void;
}) {
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  async function confirm() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const payload = await apiRequest<unknown>('/api/v1/settings/profile', {
        method: 'PATCH',
        body: { avatar: null },
      });
      onUpdated(parseSettingsAccountProfile(payload));
    } catch (caught) {
      setError(getApiErrorMessage(caught, '保存失败，请稍后重试'));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  return (
    <ModalShell
      title={tr('avatarDeleteTitle')}
      closeLabel={tr('close')}
      size="modal-xs"
      onOverlayClick={onClose}
      footer={
        <>
          <button type="button" className="btn btn-secondary btn-flex" onClick={onClose}>
            {tr('cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-flex"
            disabled={saving}
            onClick={() => void confirm()}
          >
            {tr('delete')}
          </button>
        </>
      }
    >
      <p className="modal-note">{tr('avatarDeleteDesc')}</p>
      <div className="modal-error" role="alert">
        {error}
      </div>
    </ModalShell>
  );
}
