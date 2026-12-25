'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { AuthNotice } from '@/components/auth/auth_notice';
import { AuthShell } from '@/components/auth/auth_shell';
import { useToast } from '@/components/ui/toast';
import { EmailCodeField } from '@/components/auth/email_code_field';
import { PasswordField } from '@/components/auth/password_field';
import styles from '@/app/(auth)/auth.module.css';
import { ApiError, apiRequest } from '@/lib/ui/api_client';
import {
  AUTH_EMAIL_MAX_LENGTH,
  AUTH_RESEND_SECONDS,
  type AuthFeedback,
  computeCountdownSeconds,
  createResendCountdown,
  describePasswordLoginError,
  describeSendCodeError,
  describeVerifyError,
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
  const [rateLimitDeadline, setRateLimitDeadline] = useState(0);
  const [rateLimitRemaining, setRateLimitRemaining] = useState(0);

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
    if (!rateLimitDeadline) return;
    let active = true;
    const update = () => {
      if (!active) return;
      const remaining = Math.max(0, Math.ceil((rateLimitDeadline - Date.now()) / 1000));
      setRateLimitRemaining(remaining);
      if (remaining <= 0) {
        setRateLimitDeadline(0);
        setFeedback((current) => (current?.kind === 'rate_limit' ? null : current));
      }
    };
    update();
    const timer = window.setInterval(update, 250);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [rateLimitDeadline]);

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
    if (sendingRef.current || submittingRef.current || suspended) return;
    if (computeCountdownSeconds(deadlineRef.current, Date.now()) > 0) return;
    const normalized = normalizeLoginEmail(email);
    if (!isValidLoginEmail(normalized)) {
      setFieldErrors({ email: '请输入有效的邮箱地址' });
      emailRef.current?.focus();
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
      setFeedback(next);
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

  const handlePasswordSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || sendingRef.current || suspended) return;
    if (rateLimitRemaining > 0) return;
    const normalized = normalizeLoginEmail(email);
    if (!isValidLoginEmail(normalized)) {
      setFieldErrors({ email: '请输入有效的邮箱地址' });
      emailRef.current?.focus();
      return;
    }
    if (!password) {
      setFieldErrors({ password: '请输入登录密码' });
      passwordRef.current?.focus();
      return;
    }
    setFieldErrors({});
    submittingRef.current = true;
    setSubmitting(true);
    setFeedback(null);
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
      setFeedback(next);
      if (next.kind === 'suspended') setSuspended(true);
      if (next.kind === 'rate_limit' && next.retryAfterSeconds) {
        setRateLimitDeadline(Date.now() + next.retryAfterSeconds * 1000);
        setRateLimitRemaining(next.retryAfterSeconds);
      }
      if (next.code === 'AUTH_INVALID_CREDENTIALS') {
        setPassword('');
        window.requestAnimationFrame(() => passwordRef.current?.focus());
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (!completed) {
        submittingRef.current = false;
        if (!controller.signal.aborted) setSubmitting(false);
      }
    }
  };

  const handleCodeSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || sendingRef.current || suspended) return;
    const normalized = normalizeLoginEmail(email);
    const trimmedCode = code.trim();
    const nextErrors: { email?: string; code?: string } = {};
    if (!isValidLoginEmail(normalized)) nextErrors.email = '请输入有效的邮箱地址';
    if (!isValidVerificationCode(trimmedCode)) nextErrors.code = '请输入 6 位数字验证码';
    if (nextErrors.email || nextErrors.code) {
      setFieldErrors(nextErrors);
      (nextErrors.email ? emailRef : codeRef).current?.focus();
      return;
    }
    setFieldErrors({});
    submittingRef.current = true;
    setSubmitting(true);
    setFeedback(null);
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
      setFeedback(next);
      if (next.kind === 'suspended') {
        setSuspended(true);
      } else if (next.code === 'AUTH_CODE_INVALID' || next.code === 'AUTH_CODE_EXPIRED') {
        setCode('');
        window.requestAnimationFrame(() => codeRef.current?.focus());
      }
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      if (!completed) {
        submittingRef.current = false;
        if (!controller.signal.aborted) setSubmitting(false);
      }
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
  const emailInvalid = Boolean(fieldErrors.email);
  const codeInvalid = Boolean(fieldErrors.code);
  const passwordInvalid = Boolean(fieldErrors.password);
  const rateLimited = rateLimitRemaining > 0;
  const rateLimitMessage = `尝试过于频繁，请在 ${rateLimitRemaining} 秒后重试`;
  const feedbackNode = feedback ? (
    <AuthNotice
      variant="block"
      kind={
        feedback.kind === 'rate_limit'
          ? 'warning'
          : feedback.kind === 'suspended'
            ? 'suspended'
            : 'error'
      }
    >
      {feedback.kind === 'rate_limit' ? rateLimitMessage : feedback.message}
    </AuthNotice>
  ) : null;

  return (
    <AuthShell
      title="登录 RagBase"
      customLogoUrl={customLogoUrl}
      siteName={siteName}
      hideHeading
      pageKind="login"
    >
      {method === 'password' ? (
        <form
          className={styles.form}
          method="post"
          noValidate
          aria-busy={submitting}
          onSubmit={handlePasswordSubmit}
          key="password"
        >
          {suspended ? (
            <div className={styles.suspended} role="alert" data-error-code="ACCOUNT_SUSPENDED">
              <div className={styles.suspendedTitle}>账号已停用</div>
              <p>账号已被暂停，无法登录。请联系管理员恢复后再试。</p>
              <button type="button" className={styles.switchEmail} onClick={resetForAnotherEmail}>
                使用其他邮箱
              </button>
            </div>
          ) : feedbackNode ? (
            feedbackNode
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
            {fieldErrors.email ? (
              <div id="loginEmailError" className={styles.fieldError} role="alert">
                {fieldErrors.email}
              </div>
            ) : null}
          </div>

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
            errorId={passwordInvalid ? 'loginPasswordError' : undefined}
            inputRef={passwordRef}
          />
          {fieldErrors.password ? (
            <div id="loginPasswordError" className={styles.fieldError} role="alert">
              {fieldErrors.password}
            </div>
          ) : null}

          <p className={styles.legal}>
            注册登录即代表已阅读并同意我们的 <Link href={termsHref}>用户协议</Link> 与{' '}
            <Link href={privacyHref}>隐私政策</Link>
          </p>

          <div className={styles.formLinks}>
            <Link href={forgotHref}>忘记密码</Link>
            <Link href={registerLinkHref}>立即注册</Link>
          </div>

          <button
            className={`${styles.primary} ${submitting ? styles.loading : ''}`}
            type="submit"
            disabled={busy || suspended || rateLimited}
          >
            <span className={styles.spinner} aria-hidden="true" />
            <span>
              {submitting ? '登录中…' : rateLimited ? `请等待 ${rateLimitRemaining}s` : '登录'}
            </span>
          </button>

          <div className={styles.methodSwitch} role="tablist" aria-label="切换登录方式">
            <button
              className={styles.methodTab}
              type="button"
              role="tab"
              aria-selected={true}
              disabled={busy}
              onClick={() => switchMethod('password')}
            >
              密码登录
            </button>
            <button
              className={styles.methodTab}
              type="button"
              role="tab"
              aria-selected={false}
              disabled={busy}
              onClick={() => switchMethod('code')}
            >
              验证码登录
            </button>
          </div>
        </form>
      ) : (
        <form
          className={styles.form}
          method="post"
          noValidate
          aria-busy={submitting}
          onSubmit={handleCodeSubmit}
          key="code"
        >
          {suspended ? (
            <div className={styles.suspended} role="alert" data-error-code="ACCOUNT_SUSPENDED">
              <div className={styles.suspendedTitle}>账号已停用</div>
              <p>账号已被暂停，无法登录。请联系管理员恢复后再试。</p>
              <button type="button" className={styles.switchEmail} onClick={resetForAnotherEmail}>
                使用其他邮箱
              </button>
            </div>
          ) : feedbackNode ? (
            feedbackNode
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
            {fieldErrors.email ? (
              <div id="loginEmailError" className={styles.fieldError} role="alert">
                {fieldErrors.email}
              </div>
            ) : null}
          </div>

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
            countdown={countdown}
            disabled={busy && !sending}
            invalid={codeInvalid}
            errorId={codeInvalid ? 'loginCodeError' : undefined}
            inputRef={codeRef}
          >
            {accountNotFound ? (
              <div className={styles.accountNotFound} role="status">
                <p>该邮箱尚未注册，请先注册</p>
                <Link href={registerHref}>去注册</Link>
              </div>
            ) : null}
          </EmailCodeField>
          {fieldErrors.code ? (
            <div id="loginCodeError" className={styles.fieldError} role="alert">
              {fieldErrors.code}
            </div>
          ) : null}

          <p className={styles.legal}>
            注册登录即代表已阅读并同意我们的 <Link href={termsHref}>用户协议</Link> 与{' '}
            <Link href={privacyHref}>隐私政策</Link>
          </p>

          <button
            className={`${styles.primary} ${submitting ? styles.loading : ''}`}
            type="submit"
            disabled={busy || suspended}
          >
            <span className={styles.spinner} aria-hidden="true" />
            <span>{submitting ? '登录中…' : '登录'}</span>
          </button>

          <div className={styles.methodSwitch} role="tablist" aria-label="切换登录方式">
            <button
              className={styles.methodTab}
              type="button"
              role="tab"
              aria-selected={false}
              disabled={busy}
              onClick={() => switchMethod('password')}
            >
              密码登录
            </button>
            <button
              className={styles.methodTab}
              type="button"
              role="tab"
              aria-selected={true}
              disabled={busy}
              onClick={() => switchMethod('code')}
            >
              验证码登录
            </button>
          </div>
        </form>
      )}
    </AuthShell>
  );
}
