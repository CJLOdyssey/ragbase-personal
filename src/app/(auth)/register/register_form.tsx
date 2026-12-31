'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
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

function buildHref(path: string, params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value) search.set(key, value);
  }
  const query = search.toString();
  return query ? `${path}?${query}` : path;
}

export interface RegisterFormProps {
  siteName: string;
  customLogoUrl: string | null;
  privacyHref: string;
  termsHref: string;
  nextPath: string;
  initialEmail: string;
}

interface RegisterFieldErrors {
  email?: string;
  code?: string;
  password?: string;
  confirm?: string;
}

/** Open registration: email + register-purpose code + password + confirm password. */
export function RegisterForm({
  siteName,
  customLogoUrl,
  privacyHref,
  termsHref,
  nextPath,
  initialEmail,
}: RegisterFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [code, setCode] = useState('');
  const [fieldErrors, setFieldErrors] = useState<RegisterFieldErrors>({});
  const [emailRegistered, setEmailRegistered] = useState(false);
  const [general, setGeneral] = useState<AuthFeedback | null>(null);
  const [showLoginLink, setShowLoginLink] = useState(false);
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
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const sendingRef = useRef(false);
  const submittingRef = useRef(false);
  const deadlineRef = useRef(0);
  const lockedEmailRef = useRef('');
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => controllerRef.current?.abort();
  }, []);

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

  const handleEmailChange = (value: string) => {
    setEmail(value);
    setFieldErrors((current) => ({ ...current, email: undefined }));
    setEmailRegistered(false);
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
      setEmailRegistered(false);
      focusField(emailRef.current);
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setGeneral(null);
    setFieldErrors((current) => ({ ...current, email: undefined }));
    setEmailRegistered(false);
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      await apiRequest<void>('/api/v1/auth/email-code', {
        method: 'POST',
        body: { email: normalized, purpose: 'register' },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setCodeSent(true);
      setSentEmail(normalized);
      applyResendLock(AUTH_RESEND_SECONDS);
      window.requestAnimationFrame(() => codeRef.current?.focus());
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.code === 'EMAIL_ALREADY_REGISTERED') {
        setFieldErrors((current) => ({
          ...current,
          email: '该邮箱已注册，请直接登录或找回密码',
        }));
        setEmailRegistered(true);
        return;
      }
      const next = describeSendCodeError(error);
      setGeneral({ ...next, kind: next.kind === 'smtp' ? 'smtp' : 'error' });
      if (next.retryAfterSeconds) applyResendLock(next.retryAfterSeconds);
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      sendingRef.current = false;
      if (!controller.signal.aborted) setSending(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || sendingRef.current || rateLimited) return;
    const normalized = normalizeLoginEmail(email);
    const nextErrors: RegisterFieldErrors = {};
    setEmailRegistered(false);
    setGeneral(null);
    setShowLoginLink(false);

    if (!isValidLoginEmail(normalized)) nextErrors.email = LOGIN_EMAIL_ERROR;
    if (!isValidVerificationCode(code)) nextErrors.code = VERIFICATION_CODE_ERROR;
    const passwordError = validateNewPassword(password, normalized);
    if (passwordError) nextErrors.password = passwordError;
    const confirmError = validatePasswordConfirm(password, confirm, passwordError);
    if (confirmError) nextErrors.confirm = confirmError;

    const firstInvalid = nextErrors.email
      ? emailRef.current
      : nextErrors.code
        ? codeRef.current
        : nextErrors.password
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
      await apiRequest<{ user: { id: string } }>('/api/v1/auth/register', {
        method: 'POST',
        body: { email: normalized, password, code: code.trim() },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      completed = true;
      router.replace(nextPath);
      router.refresh();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError) {
        if (error.code === 'PASSWORD_POLICY_VIOLATION') {
          setFieldErrors((current) => ({
            ...current,
            password: getApiErrorMessage(error, '密码不符合要求'),
          }));
          focusField(passwordRef.current);
        } else if (error.code === 'EMAIL_ALREADY_REGISTERED') {
          setFieldErrors((current) => ({
            ...current,
            email: '该邮箱已注册，请直接登录或找回密码',
          }));
          setEmailRegistered(true);
          focusField(emailRef.current);
        } else if (error.code === 'AUTH_CODE_INVALID' || error.code === 'AUTH_CODE_EXPIRED') {
          setFieldErrors((current) => ({
            ...current,
            code: getApiErrorMessage(error, '验证码不正确或已失效，请重新获取'),
          }));
          setCode('');
          focusField(codeRef.current);
        } else if (error.code === 'SERVICE_UNAVAILABLE') {
          setGeneral({
            code: error.code,
            message: getApiErrorMessage(error, '注册失败，请稍后重试'),
            kind: 'error',
            retryAfterSeconds: null,
          });
          setShowLoginLink(true);
        } else {
          const next = describeAuthSubmitError(error, '注册失败，请稍后重试');
          setGeneral(next);
          if (next.kind === 'rate_limit' && next.retryAfterSeconds) {
            startRateLimit(next.retryAfterSeconds);
          }
        }
      } else {
        setGeneral(describeAuthSubmitError(error, '注册失败，请稍后重试'));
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
  const loginHref = buildHref('/login', {
    email: normalizeLoginEmail(email) || undefined,
    next: nextParam,
  });
  const showRateLimitNotice = general?.kind === 'rate_limit' && rateLimited;
  const generalNode =
    general && (general.kind !== 'rate_limit' || showRateLimitNotice) ? (
      <AuthNotice variant="block" showIcon={false} kind={showRateLimitNotice ? 'warning' : 'error'}>
        {showRateLimitNotice ? formatRateLimitMessage(rateLimitRemaining) : general.message}
        {showLoginLink ? (
          <>
            {' '}
            <Link className={styles.noticeLink} href={loginHref}>
              前往登录
            </Link>
          </>
        ) : null}
      </AuthNotice>
    ) : null;
  const emailError = fieldErrors.email;
  const codeError = fieldErrors.code;
  const passwordError = fieldErrors.password;
  const confirmError = fieldErrors.confirm;

  return (
    <AuthShell
      title="注册账号"
      description={`使用邮箱创建你的 ${siteName} 账号`}
      pageKind="register"
      customLogoUrl={customLogoUrl}
      siteName={siteName}
    >
      <form
        className={styles.form}
        method="post"
        noValidate
        aria-busy={submitting}
        onSubmit={handleSubmit}
      >
        {generalNode}

        <div className={styles.field}>
          <label className={styles.fieldLabel} htmlFor="regEmail">
            邮箱
          </label>
          <div className={`${styles.control} ${emailError ? styles.invalid : ''}`}>
            <input
              ref={emailRef}
              id="regEmail"
              name="email"
              className={styles.input}
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={AUTH_EMAIL_MAX_LENGTH}
              placeholder="请输入邮箱地址"
              value={email}
              disabled={busy}
              aria-invalid={emailError ? true : undefined}
              aria-describedby={emailError ? 'regEmailError' : undefined}
              onChange={(event) => handleEmailChange(event.target.value)}
            />
          </div>
          {emailError ? (
            <div id="regEmailError" className={styles.fieldError} role="alert">
              {emailError}
              {emailRegistered ? (
                <>
                  {' '}
                  <Link href={loginHref}>直接登录</Link>
                </>
              ) : null}
            </div>
          ) : null}
        </div>

        <EmailCodeField
          id="regCode"
          value={code}
          onChange={(value) => {
            setCode(value);
            if (codeError) setFieldErrors((current) => ({ ...current, code: undefined }));
          }}
          onSend={() => void handleSendCode()}
          sending={sending}
          codeSent={codeSent}
          sentHint={codeSent ? `验证码已发送至 ${email}` : undefined}
          sentHintId="regCodeHint"
          countdown={countdown}
          disabled={submitting}
          invalid={Boolean(codeError)}
          error={codeError}
          errorId="regCodeError"
          inputRef={codeRef}
        />

        <PasswordField
          id="regPassword"
          label="设置密码，至少 12 位"
          value={password}
          onChange={(value) => {
            setPassword(value);
            setFieldErrors((current) => ({
              ...current,
              password: undefined,
              confirm: undefined,
            }));
          }}
          placeholder="请设置密码（12–128 位）"
          autoComplete="new-password"
          disabled={busy}
          invalid={Boolean(passwordError)}
          error={passwordError}
          errorId="regPasswordError"
          hint={PASSWORD_HINT}
          hintId="regPasswordHint"
          inputRef={passwordRef}
        />

        <PasswordField
          id="regConfirm"
          label="确认密码"
          value={confirm}
          onChange={(value) => {
            setConfirm(value);
            if (confirmError) setFieldErrors((current) => ({ ...current, confirm: undefined }));
          }}
          placeholder="请再次输入密码"
          autoComplete="new-password"
          disabled={busy}
          invalid={Boolean(confirmError)}
          error={confirmError}
          errorId="regConfirmError"
          inputRef={confirmRef}
        />

        <p className={styles.legal}>
          注册即代表已阅读并同意我们的 <Link href={termsHref}>用户协议</Link> 与{' '}
          <Link href={privacyHref}>隐私政策</Link>
        </p>

        <button
          className={`${styles.primary} ${submitting ? styles.loading : ''}`}
          type="submit"
          disabled={busy || rateLimited}
        >
          <span className={styles.spinner} aria-hidden="true" />
          <span>{submitting ? '注册中…' : '注册'}</span>
        </button>

        <p className={styles.formFoot}>
          <Link href={loginHref}>返回登录</Link>
        </p>
      </form>
    </AuthShell>
  );
}
