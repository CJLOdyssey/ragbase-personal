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

/** Open registration: email + password + register-purpose email code. */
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
  const [emailError, setEmailError] = useState<string | null>(null);
  const [emailRegistered, setEmailRegistered] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [general, setGeneral] = useState<AuthFeedback | null>(null);
  const [showLoginLink, setShowLoginLink] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [codeSent, setCodeSent] = useState(false);
  const [sentEmail, setSentEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [resendDeadline, setResendDeadline] = useState<number | null>(null);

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

  const handleEmailChange = (value: string) => {
    setEmail(value);
    setEmailError(null);
    setEmailRegistered(false);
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
      setEmailRegistered(false);
      emailRef.current?.focus();
      return;
    }
    sendingRef.current = true;
    setSending(true);
    setGeneral(null);
    setNotice(null);
    setEmailError(null);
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
      setNotice(`验证码已发送至 ${normalized}，有效期 10 分钟`);
      window.requestAnimationFrame(() => codeRef.current?.focus());
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && error.code === 'EMAIL_ALREADY_REGISTERED') {
        setEmailError('该邮箱已注册，请直接登录或找回密码');
        setEmailRegistered(true);
        return;
      }
      const next = describeSendCodeError(error);
      setGeneral(next);
      if (next.retryAfterSeconds) applyResendLock(next.retryAfterSeconds);
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
      sendingRef.current = false;
      if (!controller.signal.aborted) setSending(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submittingRef.current || sendingRef.current) return;
    const normalized = normalizeLoginEmail(email);
    let firstInvalid: HTMLInputElement | null = null;
    setEmailError(null);
    setEmailRegistered(false);
    setPasswordError(null);
    setConfirmError(null);
    setCodeError(null);
    setGeneral(null);
    setShowLoginLink(false);

    if (!isValidLoginEmail(normalized)) {
      setEmailError('请输入有效的邮箱地址');
      firstInvalid = emailRef.current;
    }
    const policy = validatePasswordPolicy(password, normalized);
    if (!policy.ok) {
      setPasswordError(policy.message);
      firstInvalid ??= passwordRef.current;
    }
    if (!confirm) {
      setConfirmError('请再次输入密码');
      firstInvalid ??= confirmRef.current;
    } else if (password !== confirm) {
      setConfirmError('两次输入的密码不一致');
      firstInvalid ??= confirmRef.current;
    }
    if (!isValidVerificationCode(code)) {
      setCodeError('请输入 6 位数字验证码');
      firstInvalid ??= codeRef.current;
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
      await apiRequest<{ user: { id: string } }>('/api/v1/auth/register', {
        method: 'POST',
        body: { email: normalized, password, code: code.trim() },
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      completed = true;
      setNotice('注册成功，正在进入…');
      router.replace(nextPath);
      router.refresh();
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError) {
        if (error.code === 'PASSWORD_POLICY_VIOLATION') {
          setPasswordError(error.message || '密码不符合要求');
          window.requestAnimationFrame(() => passwordRef.current?.focus());
        } else if (error.code === 'EMAIL_ALREADY_REGISTERED') {
          setEmailError('该邮箱已注册，请直接登录或找回密码');
          setEmailRegistered(true);
          window.requestAnimationFrame(() => emailRef.current?.focus());
        } else if (error.code === 'AUTH_CODE_INVALID' || error.code === 'AUTH_CODE_EXPIRED') {
          setCodeError(error.message || '验证码不正确或已失效，请重新获取');
          setCode('');
          window.requestAnimationFrame(() => codeRef.current?.focus());
        } else if (error.code === 'SERVICE_UNAVAILABLE') {
          setGeneral({
            code: error.code,
            message: error.message,
            kind: 'error',
            retryAfterSeconds: null,
          });
          setShowLoginLink(true);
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
            message: error.message || '注册失败，请稍后重试',
            kind: 'error',
            retryAfterSeconds: null,
          });
        }
      } else {
        setGeneral({
          code: 'UNEXPECTED_ERROR',
          message: '注册失败，请稍后重试',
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

  const busy = sending || submitting;
  const nextParam = nextPath === '/' ? undefined : nextPath;
  const loginHref = buildHref('/login', {
    email: normalizeLoginEmail(email) || undefined,
    next: nextParam,
  });

  return (
    <AuthShell
      title="注册账号"
      description="使用邮箱创建你的 RagBase 账号"
      hideHeading
      pageKind="register"
      customLogoUrl={customLogoUrl}
      siteName={siteName}
    >
      <form className={styles.form} noValidate aria-busy={submitting} onSubmit={handleSubmit}>
        {general ? (
          <AuthNotice kind={general.kind === 'rate_limit' ? 'info' : 'error'}>
            {general.message}
            {showLoginLink ? (
              <>
                {' '}
                <Link className={styles.noticeLink} href={loginHref}>
                  前往登录
                </Link>
              </>
            ) : null}
          </AuthNotice>
        ) : null}
        {notice ? <AuthNotice kind="success">{notice}</AuthNotice> : null}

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

        <PasswordField
          id="regPassword"
          label="设置密码，至少 12 位"
          value={password}
          onChange={(value) => {
            setPassword(value);
            setPasswordError(null);
            setConfirmError(null);
          }}
          placeholder="请设置密码（12–128 位）"
          autoComplete="new-password"
          disabled={busy}
          invalid={Boolean(passwordError)}
          errorId={passwordError ? 'regPasswordError' : undefined}
          inputRef={passwordRef}
        />
        {passwordError ? (
          <div id="regPasswordError" className={styles.fieldError} role="alert">
            {passwordError}
          </div>
        ) : null}

        <PasswordField
          id="regConfirm"
          label="确认密码"
          value={confirm}
          onChange={(value) => {
            setConfirm(value);
            setConfirmError(null);
          }}
          placeholder="请再次输入密码"
          autoComplete="new-password"
          disabled={busy}
          invalid={Boolean(confirmError)}
          errorId={confirmError ? 'regConfirmError' : undefined}
          inputRef={confirmRef}
        />
        {confirmError ? (
          <div id="regConfirmError" className={styles.fieldError} role="alert">
            {confirmError}
          </div>
        ) : null}

        <EmailCodeField
          id="regCode"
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
          errorId={codeError ? 'regCodeError' : undefined}
          inputRef={codeRef}
        />
        {codeError ? (
          <div id="regCodeError" className={styles.fieldError} role="alert">
            {codeError}
          </div>
        ) : null}

        <p className={styles.legal}>
          注册即代表已阅读并同意我们的 <Link href={termsHref}>用户协议</Link> 与{' '}
          <Link href={privacyHref}>隐私政策</Link>
        </p>

        <button
          className={`${styles.primary} ${submitting ? styles.loading : ''}`}
          type="submit"
          disabled={busy}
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
