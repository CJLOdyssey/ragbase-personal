'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { AuthNotice } from '@/components/auth/auth_notice';
import { AuthShell } from '@/components/auth/auth_shell';
import { EmailCodeField } from '@/components/auth/email_code_field';
import { PasswordField } from '@/components/auth/password_field';
import styles from '@/app/(auth)/auth.module.css';
import { validatePasswordPolicy } from '@/lib/auth/password_policy';
import { ApiError, apiRequest } from '@/lib/ui/api_client';
import {
  AUTH_EMAIL_MAX_LENGTH,
  AUTH_RESEND_SECONDS,
  type AuthFeedback,
  computeCountdownSeconds,
  createResendCountdown,
  describeSendCodeError,
  isValidLoginEmail,
  isValidVerificationCode,
  normalizeLoginEmail,
} from '@/lib/ui/auth_form';

export interface ForgotFormProps {
  siteName: string;
  customLogoUrl: string | null;
  nextPath: string;
  loggedIn: boolean;
  fromSettings: boolean;
  initialStep: 'email' | 'password';
  initialEmail: string;
}

function buildHref(path: string, params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

/** Two-step password reset / logged-in password change flow using a HttpOnly ticket. */
export function ForgotForm({
  siteName,
  customLogoUrl,
  nextPath,
  loggedIn,
  fromSettings,
  initialStep,
  initialEmail,
}: ForgotFormProps) {
  const router = useRouter();
  const [step, setStep] = useState<'email' | 'password'>(initialStep);
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [general, setGeneral] = useState<AuthFeedback | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [codeSent, setCodeSent] = useState(false);
  const [sentEmail, setSentEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [resendDeadline, setResendDeadline] = useState<number | null>(null);

  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const sendingRef = useRef(false);
  const submittingRef = useRef(false);
  const deadlineRef = useRef(0);
  const lockedEmailRef = useRef('');
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => controllerRef.current?.abort();
  }, []);

  useEffect(() => {
    if (step === 'password') {
      window.requestAnimationFrame(() => passwordRef.current?.focus());
    }
    // Focus only when the step changes; later field edits must not steal focus.
  }, [step]);

  useEffect(() => {
    if (!resendDeadline) return;
    let active = true;
    const timer = window.setInterval(() => {
      const remaining = computeCountdownSeconds(resendDeadline, Date.now());
      if (!active) return;
      setCountdown(remaining);
      if (remaining <= 0) {
        deadlineRef.current = 0;
        lockedEmailRef.current = '';
        setResendDeadline(null);
      }
    }, 250);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [resendDeadline]);

  const applyResendLock = (seconds: number) => {
    const lock = createResendCountdown(seconds, Date.now());
    lockedEmailRef.current = normalizeLoginEmail(email);
    deadlineRef.current = lock.deadlineMs;
    setResendDeadline(lock.deadlineMs);
    setCountdown(lock.seconds);
  };

  const clearResendLock = () => {
    deadlineRef.current = 0;
    lockedEmailRef.current = '';
    setResendDeadline(null);
    setCountdown(0);
  };

  const syncStepQuery = (nextStep: 'email' | 'password') => {
    const url = new URL(window.location.href);
    if (nextStep === 'password') {
      url.searchParams.set('step', 'password');
    } else {
      url.searchParams.delete('step');
    }
    window.history.replaceState(null, '', url.toString());
  };

  const handleEmailChange = (value: string) => {
    setEmail(value);
    setEmailError(null);
    setGeneral(null);
    const normalized = normalizeLoginEmail(value);
    if (
      (sentEmail && normalized !== sentEmail) ||
      (lockedEmailRef.current && normalized !== lockedEmailRef.current)
    ) {
      setCodeSent(false);
      setSentEmail('');
      setNotice(null);
      setCode('');
      setCodeError(null);
      clearResendLock();
    }
  };

  const handleSendCode = async () => {
    if (sendingRef.current || submittingRef.current) return;
    if (computeCountdownSeconds(deadlineRef.current, Date.now()) > 0) return;
    const normalized = normalizeLoginEmail(email);
    if (!isValidLoginEmail(normalized)) {
      setEmailError('请输入有效的邮箱地址');
      emailRef.current?.focus();
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setGeneral(null);
    setNotice(null);
    setEmailError(null);
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      await apiRequest<void>('/api/v1/auth/email-code', {
        method: 'POST',
        body: { email: normalized, purpose: 'reset_password' },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setCodeSent(true);
      setSentEmail(normalized);
      applyResendLock(AUTH_RESEND_SECONDS);
      setNotice('若该邮箱已注册，验证码已发送，有效期 10 分钟');
      window.requestAnimationFrame(() => codeRef.current?.focus());
    } catch (error) {
      if (controller.signal.aborted) return;
      const next = describeSendCodeError(error);
      setGeneral(next);
      if (next.retryAfterSeconds) applyResendLock(next.retryAfterSeconds);
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      sendingRef.current = false;
      if (!controller.signal.aborted) setSending(false);
    }
  };

  const handleVerify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || sendingRef.current) return;
    const normalized = normalizeLoginEmail(email);
    setEmailError(null);
    setCodeError(null);
    setGeneral(null);
    if (!isValidLoginEmail(normalized)) {
      setEmailError('请输入有效的邮箱地址');
      emailRef.current?.focus();
      return;
    }
    if (!isValidVerificationCode(code)) {
      setCodeError('请输入 6 位数字验证码');
      codeRef.current?.focus();
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      await apiRequest<{ expires_in: number }>('/api/v1/auth/password-reset/verify', {
        method: 'POST',
        body: { email: normalized, code: code.trim() },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setPasswordError(null);
      setConfirmError(null);
      setStep('password');
      syncStepQuery('password');
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError) {
        if (error.code === 'AUTH_CODE_INVALID' || error.code === 'AUTH_CODE_EXPIRED') {
          setCodeError(error.message || '验证码不正确或已失效，请重新获取');
          setCode('');
          window.requestAnimationFrame(() => codeRef.current?.focus());
        } else if (error.code === 'NETWORK_ERROR') {
          setGeneral({
            code: error.code,
            message: '网络连接失败，请检查网络后重试',
            kind: 'error',
            retryAfterSeconds: null,
          });
        } else {
          setGeneral({
            code: error.code,
            message: error.message || '验证失败，请稍后重试',
            kind: error.code === 'AUTH_LOGIN_RATE_LIMITED' ? 'rate_limit' : 'error',
            retryAfterSeconds: null,
          });
        }
      } else {
        setGeneral({
          code: 'UNEXPECTED_ERROR',
          message: '验证失败，请稍后重试',
          kind: 'error',
          retryAfterSeconds: null,
        });
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      submittingRef.current = false;
      if (!controller.signal.aborted) setSubmitting(false);
    }
  };

  const handleReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || sendingRef.current) return;
    setPasswordError(null);
    setConfirmError(null);
    setGeneral(null);
    const normalized = normalizeLoginEmail(email);
    const policy = validatePasswordPolicy(password, normalized);
    let firstInvalid: HTMLInputElement | null = null;
    if (!policy.ok) {
      setPasswordError(policy.message);
      firstInvalid = passwordRef.current;
    }
    if (!confirm) {
      setConfirmError('请再次输入新密码');
      firstInvalid ??= confirmRef.current;
    } else if (password !== confirm) {
      setConfirmError('两次输入的密码不一致');
      firstInvalid ??= confirmRef.current;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    let completed = false;
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      await apiRequest<void>('/api/v1/auth/password-reset', {
        method: 'POST',
        body: { password },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      completed = true;
      const loginUrl = buildHref('/login', {
        reset: '1',
        next: nextPath === '/' ? undefined : nextPath,
      });
      router.replace(loginUrl);
      router.refresh();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError) {
        if (error.code === 'RESET_TICKET_INVALID') {
          setStep('email');
          syncStepQuery('email');
          setPassword('');
          setConfirm('');
          setCode('');
          setCodeSent(false);
          setSentEmail('');
          setNotice(null);
          clearResendLock();
          setGeneral({
            code: error.code,
            message: '重置会话已失效，请重新验证邮箱',
            kind: 'error',
            retryAfterSeconds: null,
          });
          window.requestAnimationFrame(() => emailRef.current?.focus());
        } else if (error.code === 'PASSWORD_POLICY_VIOLATION') {
          setPasswordError(error.message || '密码不符合要求');
          window.requestAnimationFrame(() => passwordRef.current?.focus());
        } else if (error.code === 'NETWORK_ERROR') {
          setGeneral({
            code: error.code,
            message: '网络连接失败，请检查网络后重试',
            kind: 'error',
            retryAfterSeconds: null,
          });
        } else {
          setGeneral({
            code: error.code,
            message: error.message || '重置失败，请稍后重试',
            kind: error.code === 'AUTH_LOGIN_RATE_LIMITED' ? 'rate_limit' : 'error',
            retryAfterSeconds: null,
          });
        }
      } else {
        setGeneral({
          code: 'UNEXPECTED_ERROR',
          message: '重置失败，请稍后重试',
          kind: 'error',
          retryAfterSeconds: null,
        });
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (!completed) {
        submittingRef.current = false;
        if (!controller.signal.aborted) setSubmitting(false);
      }
    }
  };

  const title = fromSettings ? '修改登录密码' : '重置登录密码';
  const description = fromSettings
    ? '验证当前邮箱后设置新的登录密码，成功后需使用新密码重新登录'
    : '请输入注册邮箱接收验证码，验证后设置新密码';
  const backHref = fromSettings
    ? '/settings/general'
    : loggedIn
      ? '/'
      : buildHref('/login', { next: nextPath === '/' ? undefined : nextPath });
  const backLabel = fromSettings ? '取消并返回设置' : loggedIn ? '返回首页' : '返回登录';
  const busy = sending || submitting;

  return (
    <AuthShell
      title={title}
      description={description}
      pageKind="forgot"
      customLogoUrl={customLogoUrl}
      siteName={siteName}
    >
      {step === 'email' ? (
        <form
          className={styles.form}
          noValidate
          aria-busy={submitting}
          onSubmit={handleVerify}
          key="step-email"
        >
          {general ? (
            <AuthNotice kind={general.kind === 'rate_limit' ? 'info' : 'error'}>
              {general.message}
            </AuthNotice>
          ) : null}
          {notice ? <AuthNotice kind="success">{notice}</AuthNotice> : null}

          <div className={styles.field}>
            <label className={styles.fieldLabel} htmlFor="forgotEmail">
              {fromSettings ? '当前邮箱' : '注册邮箱'}
            </label>
            <div className={`${styles.control} ${emailError ? styles.invalid : ''}`}>
              <input
                ref={emailRef}
                id="forgotEmail"
                name="email"
                className={styles.input}
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={AUTH_EMAIL_MAX_LENGTH}
                placeholder="请输入邮箱地址"
                value={email}
                readOnly={loggedIn}
                disabled={busy}
                aria-invalid={emailError ? true : undefined}
                aria-describedby={emailError ? 'forgotEmailError' : undefined}
                onChange={(event) => handleEmailChange(event.target.value)}
              />
            </div>
            {emailError ? (
              <div id="forgotEmailError" className={styles.fieldError} role="alert">
                {emailError}
              </div>
            ) : null}
          </div>

          <EmailCodeField
            id="forgotCode"
            value={code}
            onChange={(value) => {
              setCode(value);
              setCodeError(null);
            }}
            onSend={() => void handleSendCode()}
            sending={sending}
            codeSent={codeSent}
            countdown={countdown}
            disabled={submitting}
            invalid={Boolean(codeError)}
            errorId={codeError ? 'forgotCodeError' : undefined}
            inputRef={codeRef}
          />
          {codeError ? (
            <div id="forgotCodeError" className={styles.fieldError} role="alert">
              {codeError}
            </div>
          ) : null}

          <button
            className={`${styles.primary} ${submitting ? styles.loading : ''}`}
            type="submit"
            disabled={busy}
            style={{ marginTop: 28 }}
          >
            <span className={styles.spinner} aria-hidden="true" />
            <span>{submitting ? '验证中…' : '下一步'}</span>
          </button>

          <p className={styles.formFoot}>
            <Link href={backHref}>{backLabel}</Link>
          </p>
        </form>
      ) : (
        <form
          className={styles.form}
          noValidate
          aria-busy={submitting}
          onSubmit={handleReset}
          key="step-password"
        >
          {general ? (
            <AuthNotice kind={general.kind === 'rate_limit' ? 'info' : 'error'}>
              {general.message}
            </AuthNotice>
          ) : null}
          <div className={styles.srOnly} aria-live="polite">
            步骤 2 / 2 · 设置新密码
          </div>

          <PasswordField
            id="forgotPassword"
            label="设置新密码，至少 12 位"
            value={password}
            onChange={(value) => {
              setPassword(value);
              setPasswordError(null);
              setConfirmError(null);
            }}
            placeholder="请设置新密码（12–128 位）"
            autoComplete="new-password"
            disabled={busy}
            invalid={Boolean(passwordError)}
            errorId={passwordError ? 'forgotPasswordError' : undefined}
            inputRef={passwordRef}
          />
          {passwordError ? (
            <div id="forgotPasswordError" className={styles.fieldError} role="alert">
              {passwordError}
            </div>
          ) : null}

          <PasswordField
            id="forgotConfirm"
            label="确认新密码"
            value={confirm}
            onChange={(value) => {
              setConfirm(value);
              setConfirmError(null);
            }}
            placeholder="请再次输入新密码"
            autoComplete="new-password"
            disabled={busy}
            invalid={Boolean(confirmError)}
            errorId={confirmError ? 'forgotConfirmError' : undefined}
            inputRef={confirmRef}
          />
          {confirmError ? (
            <div id="forgotConfirmError" className={styles.fieldError} role="alert">
              {confirmError}
            </div>
          ) : null}

          <button
            className={`${styles.primary} ${submitting ? styles.loading : ''}`}
            type="submit"
            disabled={busy}
            style={{ marginTop: 28 }}
          >
            <span className={styles.spinner} aria-hidden="true" />
            <span>{submitting ? '重置中…' : '确认重置'}</span>
          </button>

          <p className={styles.formFoot}>
            <Link href={backHref}>{backLabel}</Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}
