'use client';

import { useState } from 'react';
import styles from '@/app/(auth)/auth.module.css';

/** 认证页密码可见性图标：与锁定原型 B19 的眼形线稿完全一致（仅认证模块内使用）。 */
function PasswordEyeIcon({ visible }: { visible: boolean }) {
  if (visible) {
    return (
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.8 10.8 0 0 1-1.444 2.49" />
        <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
        <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
        <path d="m2 2 20 20" />
      </svg>
    );
  }
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export interface PasswordFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  autoComplete: 'current-password' | 'new-password';
  disabled?: boolean;
  invalid?: boolean;
  errorId?: string;
  /** 字段级错误文案，渲染在提示之后、字段容器内。 */
  error?: string | null;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  hint?: string;
  hintId?: string;
}

/** Rounded password control with an accessible show/hide toggle. */
export function PasswordField({
  id,
  label,
  value,
  onChange,
  placeholder,
  autoComplete,
  disabled,
  invalid,
  errorId,
  error,
  inputRef,
  hint,
  hintId,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
  const resolvedHintId = hint ? (hintId ?? `${id}Hint`) : null;
  const resolvedErrorId = error ? (errorId ?? `${id}Error`) : null;
  const describedBy = [resolvedHintId, resolvedErrorId].filter(Boolean).join(' ') || undefined;
  return (
    <div className={styles.field}>
      <label className={styles.fieldLabel} htmlFor={id}>
        {label}
      </label>
      <div className={`${styles.control} ${styles.hasAction} ${invalid ? styles.invalid : ''}`}>
        <input
          ref={inputRef}
          id={id}
          name={id}
          className={styles.input}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          placeholder={placeholder}
          value={value}
          disabled={disabled}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          className={`${styles.iconBtn} ${visible ? styles.on : ''}`}
          aria-label={visible ? '隐藏密码' : '显示密码'}
          aria-pressed={visible}
          aria-controls={id}
          disabled={disabled}
          onClick={() => setVisible((current) => !current)}
        >
          <span className={styles.eye}>
            <PasswordEyeIcon visible={false} />
          </span>
          <span className={styles.eyeSlash}>
            <PasswordEyeIcon visible />
          </span>
        </button>
      </div>
      {hint ? (
        <div id={resolvedHintId ?? undefined} className={styles.fieldHint}>
          {hint}
        </div>
      ) : null}
      {error ? (
        <div id={resolvedErrorId ?? undefined} className={styles.fieldError} role="alert">
          {error}
        </div>
      ) : null}
    </div>
  );
}
