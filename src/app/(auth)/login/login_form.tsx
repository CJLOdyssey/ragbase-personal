'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { AuthNotice } from '@/components/auth/auth_notice';
import { AuthShell } from '@/components/auth/auth_shell';
import { useToast } from '@/components/ui/toast';
import { EmailCodeField } from '@/components/auth/email_code_field';
import { PasswordField } from '@/components/auth/password_field';
import { useRateLimitLock } from '@/components/auth/use_rate_limit_lock';
import styles from '@/app/(auth)/auth.module.css';
import { ApiError, apiRequest } from '@/lib/ui/api_client';
import {
  AUTH_EMAIL_MAX_LENGTH,
  AUTH_RESEND_SECONDS,
  type AuthFeedback,
  LOGIN_EMAIL_ERROR,
  LOGIN_PASSWORD_ERROR,
  VERIFICATION_CODE_ERROR,
  computeCountdownSeconds,
  createResendCountdown,
  describePasswordLoginError,
  describeSendCodeError,
  describeVerifyError,
  formatRateLimitMessage,
  isValidLoginEmail,
  isValidVerificationCode,
  normalizeLoginEmail,
} from '@/lib/ui/auth_form';

function buildHref(path: string, params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

export interface LoginFormProps {
  siteName: string;
  customLogoUrl: string | null;
  privacyHref: string;
  termsHref: string;
  nextPath: string;
  initialEmail: string;
  statusMessage: string | null;
}

type LoginMethod = 'password' | 'code';

/** Three-page auth flow: account login with password or registered-email code. */
export function LoginForm({
  siteName,
  customLogoUrl,
  privacyHref,
  termsHref,
  nextPath,
  initialEmail,
  statusMessage,
}: LoginFormProps) {
  const router = useRouter();
  const { showToast } = useToast();
  const [method, setMethod] = useState<LoginMethod>('password');
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [sentEmail, setSentEmail] = useState('');
  const [countdown, setCountdown] = useState(0);
  const [resendDeadline, setResendDeadline] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<AuthFeedback | null>(null);
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    password?: string;
    code?: string;
  }>({});
  const [suspended, setSuspended] = useState(false);
  const [accountNotFound, setAccountNotFound] = useState(false);
  const {
    remaining: rateLimitRemaining,
    locked: rateLimited,
    start: startRateLimit,
  } = useRateLimitLock();

  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const sendingRef = useRef(false);
  const submittingRef = useRef(false);
  const deadlineRef = useRef(0);
  const lockedEmailRef = useRef('');
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!statusMessage || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const shouldShowToast = params.has('logout') || params.has('reset') || params.has('deleted');
    if (!shouldShowToast) return;

    // 先清理一次性状态参数，再展示短提示；避免刷新或前进后退重复提示。
    const tone: 'success' | 'info' = params.has('logout') ? 'success' : 'info';
    params.delete('logout');
    params.delete('reset');
    params.delete('deleted');
    const query = params.toString();
    router.replace(`${window.location.pathname}${query ? `?${query}` : ''}`, { scroll: false });
    showToast(statusMessage, tone);
  }, [router, statusMessage, showToast]);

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

  const resetTransientState = () => {
    setFeedback(null);
    setFieldErrors({});
    setSuspended(false);
    setAccountNotFound(false);
  };

  const focusField = (target: HTMLInputElement | null) => {
    window.requestAnimationFrame(() => target?.focus());
  };

  const handleEmailChange = (value: string) => {
    setEmail(value);
    const normalized = normalizeLoginEmail(value);
    if (
      (sentEmail && normalized !== sentEmail) ||
      (lockedEmailRef.current && normalized !== lockedEmailRef.current)
    ) {
      setCodeSent(false);
      setSentEmail('');
      setCode('');
      clearResendLock();
    }
    resetTransientState();
  };

  const switchMethod = (next: LoginMethod) => {
    if (sendingRef.current || submittingRef.current || next === method) return;
    setMethod(next);
    setFeedback(null);
    setSuspended(false);
    setAccountNotFound(false);
    setFieldErrors({});
    if (next === 'code') {
      window.requestAnimationFrame(() => (codeSent ? codeRef.current : emailRef.current)?.focus());
    } else {
      window.requestAnimationFrame(() => passwordRef.current?.focus());
    }
  };

  const resetForAnotherEmail = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    sendingRef.current = false;
    submittingRef.current = false;
    setSending(false);
    setSubmitting(false);
    resetTransientState();
    setCode('');
    setPassword('');
    setCodeSent(false);
    setSentEmail('');
    setEmail('');
    clearResendLock();
    window.requestAnimationFrame(() => emailRef.current?.focus());
  };

  const handleSendCode = async () => {
    if (sendingRef.current || submittingRef.current || suspended || rateLimited) return;
    if (computeCountdownSeconds(deadlineRef.current, Date.now()) > 0) return;
    const normalized = normalizeLoginEmail(email);
    if (!isValidLoginEmail(normalized)) {
      setFieldErrors({ email: LOGIN_EMAIL_ERROR });
      focusField(emailRef.current);
      return;
    }
    setFieldErrors({});
    sendingRef.current = true;
    setSending(true);
    setFeedback(null);
    setAccountNotFound(false);
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      await apiRequest<void>('/api/v1/auth/email-code', {
        method: 'POST',
        body: { email: normalized, purpose: 'login' },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setCodeSent(true);
      setSentEmail(normalized);
      applyResendLock(AUTH_RESEND_SECONDS);
      window.requestAnimationFrame(() => codeRef.current?.focus());
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.code === 'AUTH_ACCOUNT_NOT_FOUND') {
        setAccountNotFound(true);
        setFeedback(null);
        return;
      }
      const next = describeSendCodeError(error);
      // 发送验证码的限流走重新发送锁定与消息文案，不进入登录提交的限流倒计时。
      setFeedback({ ...next, kind: next.kind === 'smtp' ? 'smtp' : 'error' });
      if (next.retryAfterSeconds) applyResendLock(next.retryAfterSeconds);
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      sendingRef.current = false;
      if (!controller.signal.aborted) setSending(false);
    }
  };

  const finishLogin = () => {
    router.replace(nextPath);
    router.refresh();
  };

  const applyLoginFailure = (next: AuthFeedback) => {
    setFeedback(next);
    if (next.kind === 'suspended') {
      setSuspended(true);
    } else if (next.kind === 'rate_limit' && next.retryAfterSeconds) {
      startRateLimit(next.retryAfterSeconds);
    }
  };

  const handlePasswordSubmit = async () => {
    if (submittingRef.current || sendingRef.current || suspended || rateLimited) return;
    const normalized = normalizeLoginEmail(email);
    const nextErrors: { email?: string; password?: string } = {};
    if (!isValidLoginEmail(normalized)) nextErrors.email = LOGIN_EMAIL_ERROR;
    if (!password) nextErrors.password = LOGIN_PASSWORD_ERROR;
    if (nextErrors.email || nextErrors.password) {
      setFieldErrors(nextErrors);
      focusField(nextErrors.email ? emailRef.current : passwordRef.current);
      return;
    }
    setFieldErrors({});
    setFeedback(null);
    submittingRef.current = true;
    setSubmitting(true);
    let completed = false;
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      await apiRequest<{ user: { id: string } }>('/api/v1/auth/login/password', {
        method: 'POST',
        body: { email: normalized, password },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      completed = true;
      finishLogin();
    } catch (error) {
      if (controller.signal.aborted) return;
      const next = describePasswordLoginError(error);
      applyLoginFailure(next);
      if (next.code === 'AUTH_INVALID_CREDENTIALS') {
        setPassword('');
        focusField(passwordRef.current);
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (!completed) {
        submittingRef.current = false;
        if (!controller.signal.aborted) setSubmitting(false);
      }
    }
  };

  const handleCodeSubmit = async () => {
    if (submittingRef.current || sendingRef.current || suspended || rateLimited) return;
    const normalized = normalizeLoginEmail(email);
    const trimmedCode = code.trim();
    const nextErrors: { email?: string; code?: string } = {};
    if (!isValidLoginEmail(normalized)) nextErrors.email = LOGIN_EMAIL_ERROR;
    if (!isValidVerificationCode(trimmedCode)) nextErrors.code = VERIFICATION_CODE_ERROR;
    if (nextErrors.email || nextErrors.code) {
      setFieldErrors(nextErrors);
      focusField(nextErrors.email ? emailRef.current : codeRef.current);
      return;
    }
    setFieldErrors({});
    setFeedback(null);
    submittingRef.current = true;
    setSubmitting(true);
    let completed = false;
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      await apiRequest<{ user: { id: string } }>('/api/v1/auth/verify', {
        method: 'POST',
        body: { email: normalized, code: trimmedCode },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      completed = true;
      finishLogin();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.code === 'AUTH_ACCOUNT_NOT_FOUND') {
        setAccountNotFound(true);
        setFeedback(null);
        return;
      }
      const next = describeVerifyError(error);
      applyLoginFailure(next);
      if (next.code === 'AUTH_CODE_INVALID' || next.code === 'AUTH_CODE_EXPIRED') {
        setCode('');
        focusField(codeRef.current);
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (!completed) {
        submittingRef.current = false;
        if (!controller.signal.aborted) setSubmitting(false);
      }
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (method === 'password') {
      void handlePasswordSubmit();
    } else {
      void handleCodeSubmit();
    }
  };

  const busy = sending || submitting;
  const nextParam = nextPath === '/' ? undefined : nextPath;
  const forgotHref = buildHref('/forgot', { next: nextParam });
  const registerHref = buildHref('/register', {
    email: accountNotFound ? normalizeLoginEmail(email) : undefined,
    next: nextParam,
  });
  const registerLinkHref = buildHref('/register', { next: nextParam });
  const emailError = fieldErrors.email;
  const emailInvalid = Boolean(emailError);
  const codeInvalid = Boolean(fieldErrors.code);
  const passwordInvalid = Boolean(fieldErrors.password);
  const showRateLimitNotice = feedback?.kind === 'rate_limit' && rateLimited;
  const feedbackNode =
    feedback && (feedback.kind !== 'rate_limit' || showRateLimitNotice) ? (
      <AuthNotice variant="block" showIcon={false} kind={showRateLimitNotice ? 'warning' : 'error'}>
        {showRateLimitNotice ? formatRateLimitMessage(rateLimitRemaining) : feedback.message}
      </AuthNotice>
    ) : null;

  return (
    <AuthShell
      title={`登录 ${siteName}`}
      customLogoUrl={customLogoUrl}
      siteName={siteName}
      hideHeading
      pageKind="login"
    >
      <form
        className={styles.form}
        method="post"
        noValidate
        aria-busy={submitting}
        onSubmit={handleSubmit}
      >
        {suspended ? (
          <div className={styles.suspended} role="alert" data-error-code="ACCOUNT_SUSPENDED">
            <div className={styles.suspendedTitle}>账号已停用</div>
            <p>账号已被暂停，无法登录。请联系管理员恢复后再试。</p>
            <button type="button" className={styles.switchEmail} onClick={resetForAnotherEmail}>
              使用其他邮箱
            </button>
          </div>
        ) : null}

        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="loginEmail">
            邮箱
          </label>
          <div className={`${styles.control} ${emailInvalid ? styles.invalid : ''}`}>
            <input
              ref={emailRef}
              id="loginEmail"
              name="email"
              className={styles.input}
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={AUTH_EMAIL_MAX_LENGTH}
              placeholder="请输入邮箱地址"
              value={email}
              disabled={busy}
              aria-invalid={emailInvalid || undefined}
              aria-describedby={emailInvalid ? 'loginEmailError' : undefined}
              onChange={(event) => {
                handleEmailChange(event.target.value);
                if (fieldErrors.email)
                  setFieldErrors((current) => ({ ...current, email: undefined }));
              }}
            />
          </div>
          {emailError ? (
            <div id="loginEmailError" className={styles.fieldError} role="alert">
              {emailError}
            </div>
          ) : null}
        </div>

        {method === 'password' ? (
          <PasswordField
            id="loginPassword"
            label="密码"
            value={password}
            onChange={(value) => {
              setPassword(value);
              if (passwordInvalid)
                setFieldErrors((current) => ({ ...current, password: undefined }));
            }}
            placeholder="请输入密码"
            autoComplete="current-password"
            disabled={busy}
            invalid={passwordInvalid}
            error={fieldErrors.password}
            errorId="loginPasswordError"
            inputRef={passwordRef}
          />
        ) : (
          <EmailCodeField
            id="loginCode"
            value={code}
            onChange={(value) => {
              setCode(value);
              if (codeInvalid) setFieldErrors((current) => ({ ...current, code: undefined }));
              if (accountNotFound) setAccountNotFound(false);
            }}
            onSend={() => void handleSendCode()}
            sending={sending}
            codeSent={codeSent}
            sentHint={codeSent && !accountNotFound ? `验证码已发送至 ${email}` : undefined}
            sentHintId="loginCodeHint"
            countdown={countdown}
            disabled={busy && !sending}
            invalid={codeInvalid}
            error={fieldErrors.code}
            errorId="loginCodeError"
            inputRef={codeRef}
          >
            {accountNotFound ? (
              <div className={styles.accountNotFound} role="status">
                <p>该邮箱尚未注册，请先注册</p>
                <Link href={registerHref}>去注册</Link>
              </div>
            ) : null}
          </EmailCodeField>
        )}

        <p className={styles.legal}>
          注册登录即代表已阅读并同意我们的 <Link href={termsHref}>用户协议</Link> 与{' '}
          <Link href={privacyHref}>隐私政策</Link>
        </p>

        <div className={styles.formLinks}>
          <Link href={forgotHref}>忘记密码</Link>
          <Link href={registerLinkHref}>立即注册</Link>
        </div>

        {feedbackNode}

        <button
          className={`${styles.primary} ${submitting ? styles.loading : ''}`}
          type="submit"
          disabled={busy || suspended || rateLimited}
        >
          <span className={styles.spinner} aria-hidden="true" />
          <span>{submitting ? '登录中…' : '登录'}</span>
        </button>

        <div className={styles.methodSwitch}>
          <button
            className={styles.methodTab}
            type="button"
            disabled={busy}
            onClick={() => switchMethod(method === 'password' ? 'code' : 'password')}
          >
            {method === 'password' ? '验证码登录' : '密码登录'}
          </button>
        </div>
      </form>
    </AuthShell>
  );
}
