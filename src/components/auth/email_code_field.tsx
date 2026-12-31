'use client';

import type { RefObject } from 'react';
import styles from '@/app/(auth)/auth.module.css';

export interface EmailCodeFieldProps {
  id: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  sending: boolean;
  codeSent: boolean;
  countdown: number;
  disabled?: boolean;
  invalid?: boolean;
  errorId?: string;
  /** 字段级错误文案，渲染在提示之后、字段容器内。 */
  error?: string | null;
  /** 验证码发送成功后的字段级确认文案（企业规范：成功后必须有明确载体）。 */
  sentHint?: string;
  /** 发送成功提示的 id；未提供时不进入 aria-describedby（找回密码页按原型不关联）。 */
  sentHintId?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
  /** Optional extra content directly under the code row (e.g. not-registered CTA). */
  children?: React.ReactNode;
}

/** 6-digit code input with an inset resend button and live countdown label. */
export function EmailCodeField({
  id,
  label = '邮箱验证码',
  value,
  onChange,
  onSend,
  sending,
  codeSent,
  countdown,
  disabled,
  invalid,
  errorId,
  error,
  sentHint,
  sentHintId,
  inputRef,
  children,
}: EmailCodeFieldProps) {
  const resendLocked = countdown > 0;
  const sendLabel = sending
    ? '发送中…'
    : resendLocked
      ? `重新发送 (${countdown}s)`
      : codeSent
        ? '重新发送'
        : '发送验证码';
  const showHint = Boolean(sentHint) && !error;
  const resolvedErrorId = error ? (errorId ?? `${id}Error`) : null;
  const describedBy = [showHint ? sentHintId : null, resolvedErrorId].filter(Boolean).join(' ');
  return (
    <div className={styles.field}>
      <label className={styles.fieldLabel} htmlFor={id}>
        {label}
      </label>
      <div className={`${styles.codeRow} ${invalid ? styles.invalid : ''}`}>
        <div className={styles.codeInner}>
          <input
            ref={inputRef}
            id={id}
            name={id}
            className={styles.input}
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="请输入验证码"
            value={value}
            disabled={disabled}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy || undefined}
            onChange={(event) => onChange(event.target.value.replace(/[^\d]/g, '').slice(0, 6))}
          />
        </div>
        <button
          type="button"
          id={`${id}SendBtn`}
          className={styles.sendBtn}
          disabled={disabled || sending || resendLocked}
          aria-label={resendLocked ? `${countdown} 秒后可重新发送验证码` : sendLabel}
          onClick={onSend}
        >
          {sendLabel}
        </button>
      </div>
      {showHint ? (
        <div id={sentHintId} className={styles.fieldHint} role="status">
          {sentHint}
        </div>
      ) : null}
      {error ? (
        <div id={resolvedErrorId ?? undefined} className={styles.fieldError} role="alert">
          {error}
        </div>
      ) : null}
      {children}
    </div>
  );
}
