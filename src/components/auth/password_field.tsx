'use client';

import { useState } from 'react';
import { Icon } from '@/components/icons';
import styles from '@/app/(auth)/auth.module.css';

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
  inputRef?: React.RefObject<HTMLInputElement | null>;
  hint?: string;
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
  inputRef,
  hint,
}: PasswordFieldProps) {
  const [visible, setVisible] = useState(false);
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
          aria-describedby={errorId || undefined}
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
            <Icon name="eye" size={20} />
          </span>
          <span className={styles.eyeSlash}>
            <Icon name="eye-off" size={20} />
          </span>
        </button>
      </div>
      {hint ? <div className={styles.fieldHint}>{hint}</div> : null}
    </div>
  );
}
