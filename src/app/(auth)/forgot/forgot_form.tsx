'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { AuthNotice } from '@/components/auth/auth_notice';
import { AuthShell } from '@/components/auth/auth_shell';
import { EmailCodeField } from '@/components/auth/email_code_field';
import { PasswordField } from '@/components/auth/password_field';
import { useRateLimitLock } from '@/components/auth/use_rate_limit_lock';
import styles from '@/app/(auth)/auth.module.css';
import { ApiError, apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  AUTH_EMAIL_MAX_LENGTH,
  AUTH_RESEND_SECONDS,
  type AuthFeedback,
  LOGIN_EMAIL_ERROR,
  PASSWORD_HINT,
  VERIFICATION_CODE_ERROR,
  computeCountdownSeconds,
  createResendCountdown,
  describeAuthSubmitError,
  describeSendCodeError,
  formatRateLimitMessage,
  isValidLoginEmail,
  isValidVerificationCode,
  normalizeLoginEmail,
  validateNewPassword,
  validatePasswordConfirm,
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
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    code?: string;
    password?: string;
    confirm?: string;
  }>({});
  const [general, setGeneral] = useState<AuthFeedback | null>(null);
  const [codeSent, setCodeSent] = useState(false);
  const [sentEmail, setSentEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [resendDeadline, setResendDeadline] = useState<number | null>(null);
  const {
    remaining: rateLimitRemaining,
    locked: rateLimited,
    start: startRateLimit,
  } = useRateLimitLock();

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

  const focusEmailOnStepRef = useRef(false);

  useEffect(() => {
    if (step === 'password') {
      window.requestAnimationFrame(() => passwordRef.current?.focus());
      return;
    }
    if (focusEmailOnStepRef.current) {
      focusEmailOnStepRef.current = false;
      window.requestAnimationFrame(() => emailRef.current?.focus());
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

  const focusField = (target: HTMLInputElement | null) => {
    window.requestAnimationFrame(() => target?.focus());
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

  const changeEmail = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    focusEmailOnStepRef.current = true;
    setStep('email');
    syncStepQuery('email');
    setFieldErrors({});
    setGeneral(null);
  };

  const handleEmailChange = (value: string) => {
    setEmail(value);
    setFieldErrors((current) => ({ ...current, email: undefined }));
    setGeneral(null);
    const normalized = normalizeLoginEmail(value);
    if (
      (sentEmail && normalized !== sentEmail) ||
      (lockedEmailRef.current && normalized !== lockedEmailRef.current)
    ) {
      setCodeSent(false);
      setSentEmail('');
      setCode('');
      setFieldErrors((current) => ({ ...current, code: undefined }));
      clearResendLock();
    }
  };

  const handleSendCode = async () => {
    if (sendingRef.current || submittingRef.current || rateLimited) return;
    if (computeCountdownSeconds(deadlineRef.current, Date.now()) > 0) return;
    const normalized = normalizeLoginEmail(email);
    if (!isValidLoginEmail(normalized)) {
      setFieldErrors((current) => ({ ...current, email: LOGIN_EMAIL_ERROR }));
      focusField(emailRef.current);
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setGeneral(null);
    setFieldErrors((current) => ({ ...current, email: undefined }));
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
      window.requestAnimationFrame(() => codeRef.current?.focus());
    } catch (error) {
      if (controller.signal.aborted) return;
      const next = describeSendCodeError(error);
      setGeneral({ ...next, kind: next.kind === 'smtp' ? 'smtp' : 'error' });
      if (next.retryAfterSeconds) applyResendLock(next.retryAfterSeconds);
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      sendingRef.current = false;
      if (!controller.signal.aborted) setSending(false);
    }
  };

  const handleVerify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || sendingRef.current || rateLimited) return;
    const normalized = normalizeLoginEmail(email);
    const nextErrors: { email?: string; code?: string } = {};
    if (!isValidLoginEmail(normalized)) nextErrors.email = LOGIN_EMAIL_ERROR;
    if (!isValidVerificationCode(code)) nextErrors.code = VERIFICATION_CODE_ERROR;
    setGeneral(null);
    if (nextErrors.email || nextErrors.code) {
      setFieldErrors(nextErrors);
      focusField(nextErrors.email ? emailRef.current : codeRef.current);
      return;
    }
    setFieldErrors({});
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
      setFieldErrors({});
      setStep('password');
      syncStepQuery('password');
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError) {
        if (error.code === 'AUTH_CODE_INVALID' || error.code === 'AUTH_CODE_EXPIRED') {
          setFieldErrors((current) => ({
            ...current,
            code: getApiErrorMessage(error, '验证码不正确或已失效，请重新获取'),
          }));
          setCode('');
          focusField(codeRef.current);
        } else {
          const next = describeAuthSubmitError(error, '验证失败，请稍后重试');
          setGeneral(next);
          if (next.kind === 'rate_limit' && next.retryAfterSeconds) {
            startRateLimit(next.retryAfterSeconds);
          }
        }
      } else {
        setGeneral(describeAuthSubmitError(error, '验证失败，请稍后重试'));
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      submittingRef.current = false;
      if (!controller.signal.aborted) setSubmitting(false);
    }
  };

  const handleReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || sendingRef.current || rateLimited) return;
    setGeneral(null);
    const normalized = normalizeLoginEmail(email);
    const nextErrors: { password?: string; confirm?: string } = {};
    const passwordError = validateNewPassword(password, normalized);
    if (passwordError) nextErrors.password = passwordError;
    const confirmError = validatePasswordConfirm(password, confirm, passwordError);
    if (confirmError) nextErrors.confirm = confirmError;
    const firstInvalid = nextErrors.password
      ? passwordRef.current
      : nextErrors.confirm
        ? confirmRef.current
        : null;
    if (firstInvalid) {
      setFieldErrors(nextErrors);
      focusField(firstInvalid);
      return;
    }
    setFieldErrors({});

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
        reset: fromSettings ? 'settings' : '1',
        next: nextPath === '/' ? undefined : nextPath,
      });
      router.replace(loginUrl);
      router.refresh();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError) {
        if (error.code === 'RESET_TICKET_INVALID') {
          focusEmailOnStepRef.current = true;
          setStep('email');
          syncStepQuery('email');
          setFieldErrors({});
          setPassword('');
          setConfirm('');
          setCode('');
          setCodeSent(false);
          setSentEmail('');
          clearResendLock();
          setGeneral({
            code: error.code,
            message: '重置会话已失效，请重新验证邮箱',
            kind: 'error',
            retryAfterSeconds: null,
          });
        } else if (error.code === 'PASSWORD_POLICY_VIOLATION') {
          setFieldErrors((current) => ({
            ...current,
            password: getApiErrorMessage(error, '密码不符合要求'),
          }));
          focusField(passwordRef.current);
        } else {
          const next = describeAuthSubmitError(error, '重置失败，请稍后重试');
          setGeneral(next);
          if (next.kind === 'rate_limit' && next.retryAfterSeconds) {
            startRateLimit(next.retryAfterSeconds);
          }
        }
      } else {
        setGeneral(describeAuthSubmitError(error, '重置失败，请稍后重试'));
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (!completed) {
        submittingRef.current = false;
        if (!controller.signal.aborted) setSubmitting(false);
      }
    }
  };

  const step2 = step === 'password';
  const title = fromSettings ? '修改登录密码' : '重置登录密码';
  const description = fromSettings
    ? step2
      ? '邮箱验证已通过，请设置新的登录密码，成功后需重新登录'
      : '验证当前邮箱后设置新的登录密码，成功后需使用新密码重新登录'
    : step2
      ? '邮箱验证已通过，请设置新的登录密码'
      : '请输入注册邮箱接收验证码，验证后设置新密码';
  const backHref = fromSettings
    ? '/settings/account'
    : buildHref('/login', { next: nextPath === '/' ? undefined : nextPath });
  const backLabel = fromSettings ? '取消并返回设置' : '返回登录';
  const busy = sending || submitting;
  const showRateLimitNotice = general?.kind === 'rate_limit' && rateLimited;
  const generalNode =
    general && (general.kind !== 'rate_limit' || showRateLimitNotice) ? (
      <AuthNotice variant="block" showIcon={false} kind={showRateLimitNotice ? 'warning' : 'error'}>
        {showRateLimitNotice ? formatRateLimitMessage(rateLimitRemaining) : general.message}
      </AuthNotice>
    ) : null;
  const emailError = fieldErrors.email;
  const codeError = fieldErrors.code;
  const passwordError = fieldErrors.password;
  const confirmError = fieldErrors.confirm;

  return (
    <AuthShell
      title={title}
      description={description}
      pageKind="forgot"
      customLogoUrl={customLogoUrl}
      siteName={siteName}
    >
      <ol className={styles.steps} aria-label="重置密码步骤">
        <li
          className={`${styles.step} ${step2 ? styles.stepDone : styles.stepActive}`}
          aria-current={step2 ? undefined : 'step'}
        >
          <span className={styles.stepNum}>{step2 ? <Icon name="check" size={12} /> : '1'}</span>
          <span>验证邮箱</span>
        </li>
        <li className={styles.stepSep} aria-hidden="true" />
        <li
          className={`${styles.step} ${step2 ? styles.stepActive : ''}`}
          aria-current={step2 ? 'step' : undefined}
        >
          <span className={styles.stepNum}>2</span>
          <span>设置新密码</span>
        </li>
      </ol>

      {!step2 ? (
        <form
          className={styles.form}
          method="post"
          noValidate
          aria-busy={submitting}
          onSubmit={handleVerify}
          key="step-email"
        >
          {generalNode}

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
              if (codeError) setFieldErrors((current) => ({ ...current, code: undefined }));
            }}
            onSend={() => void handleSendCode()}
            sending={sending}
            codeSent={codeSent}
            sentHint={codeSent ? '若该邮箱已注册，验证码已发送，有效期 10 分钟' : undefined}
            countdown={countdown}
            disabled={submitting}
            invalid={Boolean(codeError)}
            error={codeError}
            errorId="forgotCodeError"
            inputRef={codeRef}
          />

          <button
            className={`${styles.primary} ${styles.primarySpaced} ${submitting ? styles.loading : ''}`}
            type="submit"
            disabled={busy || rateLimited}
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
          method="post"
          noValidate
          aria-busy={submitting}
          onSubmit={handleReset}
          key="step-password"
        >
          {generalNode}
          <div className={styles.srOnly} aria-live="polite">
            步骤 2 / 2 · 设置新密码
          </div>
          <div className={styles.identity}>
            <span>正在重置</span>
            <b className={styles.identityEmail}>{email}</b>
            <button type="button" className={styles.switchEmail} onClick={changeEmail}>
              更换邮箱
            </button>
          </div>

          <PasswordField
            id="forgotPassword"
            label="设置新密码，至少 12 位"
            value={password}
            onChange={(value) => {
              setPassword(value);
              setFieldErrors((current) => ({
                ...current,
                password: undefined,
                confirm: undefined,
              }));
            }}
            placeholder="请设置新密码（12–128 位）"
            autoComplete="new-password"
            disabled={busy}
            invalid={Boolean(passwordError)}
            error={passwordError}
            errorId="forgotPasswordError"
            hint={PASSWORD_HINT}
            hintId="forgotPasswordHint"
            inputRef={passwordRef}
          />

          <PasswordField
            id="forgotConfirm"
            label="确认新密码"
            value={confirm}
            onChange={(value) => {
              setConfirm(value);
              if (confirmError) setFieldErrors((current) => ({ ...current, confirm: undefined }));
            }}
            placeholder="请再次输入新密码"
            autoComplete="new-password"
            disabled={busy}
            invalid={Boolean(confirmError)}
            error={confirmError}
            errorId="forgotConfirmError"
            inputRef={confirmRef}
          />

          <button
            className={`${styles.primary} ${styles.primarySpaced} ${submitting ? styles.loading : ''}`}
            type="submit"
            disabled={busy || rateLimited}
          >
            <span className={styles.spinner} aria-hidden="true" />
            <span>{submitting ? '重置中…' : fromSettings ? '确认修改' : '确认重置'}</span>
          </button>

          <p className={styles.formFoot}>
            <Link href={backHref}>{backLabel}</Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}
