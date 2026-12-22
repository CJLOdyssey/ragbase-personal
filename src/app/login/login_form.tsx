'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { BrandLogo, Icon } from '@/components/icons';
import {
  AUTH_EMAIL_MAX_LENGTH,
  AUTH_RESEND_SECONDS,
  type AuthFeedback,
  computeCountdownSeconds,
  createResendCountdown,
  describeSendCodeError,
  describeVerifyError,
  isValidLoginEmail,
  isValidVerificationCode,
  normalizeLoginEmail,
} from '@/lib/ui/auth_form';
import { apiRequest } from '@/lib/ui/api_client';

const DEFAULT_SITE_LOGO_URL = '/assets/logo/default_logo.svg';
const ANNOUNCEMENT_DISMISS_KEY = 'ragbase_login_announcement_dismissed';
const announcementListeners = new Set<() => void>();

function subscribeAnnouncement(listener: () => void): () => void {
  announcementListeners.add(listener);
  return () => {
    announcementListeners.delete(listener);
  };
}

function notifyAnnouncementDismissed(): void {
  for (const listener of announcementListeners) {
    listener();
  }
}

export interface LoginFormProps {
  siteName: string;
  logoUrl: string;
  announcement: string | null;
  privacyHref: string;
  termsHref: string;
  nextPath: string;
}

/**
 * Email-verification login surface preserving the prototype auth card skeleton.
 *
 * Sending a code and submitting the code are mutually exclusive synchronous
 * actions; the resend deadline is tracked in a ref before the network call so
 * rapid duplicate activations cannot bypass the local lock.
 */
export function LoginForm({
  siteName,
  logoUrl,
  announcement,
  privacyHref,
  termsHref,
  nextPath,
}: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [agreementAccepted, setAgreementAccepted] = useState(false);
  const [codeSent, setCodeSent] = useState(false);
  const [sentEmail, setSentEmail] = useState('');
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<AuthFeedback | null>(null);
  const [suspended, setSuspended] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [resendDeadline, setResendDeadline] = useState<number | null>(null);
  const announcementDismissed = useSyncExternalStore(
    subscribeAnnouncement,
    () => {
      if (!announcement) {
        return false;
      }
      try {
        return window.sessionStorage.getItem(ANNOUNCEMENT_DISMISS_KEY) === announcement;
      } catch {
        return false;
      }
    },
    () => false,
  );

  const emailRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const agreementRef = useRef<HTMLInputElement>(null);
  const sendingRef = useRef(false);
  const verifyingRef = useRef(false);
  const deadlineRef = useRef(0);
  const lockedEmailRef = useRef('');
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      controllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!resendDeadline) {
      return;
    }
    let active = true;
    const timer = window.setInterval(() => {
      const remaining = computeCountdownSeconds(resendDeadline, Date.now());
      if (!active) {
        return;
      }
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
    const normalized = normalizeLoginEmail(value);
    if (
      (sentEmail && normalized !== sentEmail) ||
      (lockedEmailRef.current && normalized !== lockedEmailRef.current)
    ) {
      setCodeSent(false);
      setSentEmail('');
      setNotice(null);
      clearResendLock();
    }
    if (suspended) {
      setSuspended(false);
    }
    if (feedback && feedback.kind !== 'suspended') {
      setFeedback(null);
    }
  };

  const dismissAnnouncement = () => {
    if (!announcement) {
      return;
    }
    try {
      window.sessionStorage.setItem(ANNOUNCEMENT_DISMISS_KEY, announcement);
    } catch {
      // Session storage can be unavailable in hardened browser contexts.
    }
    notifyAnnouncementDismissed();
  };

  const resetForAnotherEmail = () => {
    controllerRef.current?.abort();
    controllerRef.current = null;
    sendingRef.current = false;
    verifyingRef.current = false;
    setSending(false);
    setVerifying(false);
    setSuspended(false);
    setFeedback(null);
    setNotice(null);
    setCode('');
    setCodeSent(false);
    setSentEmail('');
    setEmail('');
    clearResendLock();
    window.requestAnimationFrame(() => emailRef.current?.focus());
  };

  const validateAgreement = (): boolean => {
    if (agreementAccepted) {
      return true;
    }
    setFeedback({
      code: 'AGREEMENT_REQUIRED',
      message: '请先阅读并同意《隐私政策》和《用户协议》',
      kind: 'error',
      retryAfterSeconds: null,
    });
    agreementRef.current?.focus();
    return false;
  };

  const handleSendCode = async () => {
    if (sendingRef.current || verifyingRef.current || suspended) {
      return;
    }
    if (computeCountdownSeconds(deadlineRef.current, Date.now()) > 0) {
      return;
    }
    const normalized = normalizeLoginEmail(email);
    if (!isValidLoginEmail(normalized)) {
      setFeedback({
        code: 'EMAIL_INVALID',
        message: '请输入有效的邮箱地址',
        kind: 'error',
        retryAfterSeconds: null,
      });
      return;
    }
    if (!validateAgreement()) {
      return;
    }

    sendingRef.current = true;
    setSending(true);
    setFeedback(null);
    setNotice(null);
    const controller = new AbortController();
    controllerRef.current = controller;

    try {
      await apiRequest<void>('/api/v1/auth/email-code', {
        method: 'POST',
        body: { email: normalized, purpose: 'login' },
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        return;
      }
      setCodeSent(true);
      setSentEmail(normalized);
      applyResendLock(AUTH_RESEND_SECONDS);
      setNotice(`验证码已发送至 ${normalized}，有效期 10 分钟`);
      window.requestAnimationFrame(() => codeRef.current?.focus());
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      const nextFeedback = describeSendCodeError(error);
      setFeedback(nextFeedback);
      if (nextFeedback.retryAfterSeconds) {
        applyResendLock(nextFeedback.retryAfterSeconds);
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      sendingRef.current = false;
      if (!controller.signal.aborted) {
        setSending(false);
      }
    }
  };

  const handleVerify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (suspended || verifyingRef.current || sendingRef.current) {
      return;
    }
    const normalized = normalizeLoginEmail(email);
    const trimmedCode = code.trim();
    if (!isValidLoginEmail(normalized)) {
      setFeedback({
        code: 'EMAIL_INVALID',
        message: '请输入有效的邮箱地址',
        kind: 'error',
        retryAfterSeconds: null,
      });
      return;
    }
    if (!isValidVerificationCode(trimmedCode)) {
      setFeedback({
        code: 'CODE_INVALID',
        message: '请输入 6 位数字验证码',
        kind: 'error',
        retryAfterSeconds: null,
      });
      return;
    }
    if (!validateAgreement()) {
      return;
    }

    verifyingRef.current = true;
    setVerifying(true);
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
      if (controller.signal.aborted) {
        return;
      }
      completed = true;
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      setNotice('登录成功，正在进入…');
      router.replace(nextPath);
      router.refresh();
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      const nextFeedback = describeVerifyError(error);
      setFeedback(nextFeedback);
      if (nextFeedback.kind === 'suspended') {
        setSuspended(true);
      } else if (
        nextFeedback.code === 'AUTH_CODE_INVALID' ||
        nextFeedback.code === 'AUTH_CODE_EXPIRED'
      ) {
        setCode('');
        window.requestAnimationFrame(() => codeRef.current?.focus());
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
      if (!completed) {
        verifyingRef.current = false;
        if (!controller.signal.aborted) {
          setVerifying(false);
        }
      }
    }
  };

  const resendLocked = countdown > 0;
  const sendLabel = sending
    ? '发送中…'
    : resendLocked
      ? `重新发送 (${countdown}s)`
      : codeSent
        ? '重新发送'
        : '发送验证码';

  return (
    <>
      {announcement && !announcementDismissed ? (
        <div className="announcement-bar" role="status">
          <Icon name="info" size={15} />
          <p>{announcement}</p>
          <button
            type="button"
            className="announcement-dismiss"
            aria-label="关闭公告"
            onClick={dismissAnnouncement}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}
      <div className="app auth-app">
        <div className="auth-gate">
          <div className="modal auth-modal">
            <div className="modal-body">
              <div className="auth-logo">
                {logoUrl && logoUrl !== DEFAULT_SITE_LOGO_URL ? (
                  <Image src={logoUrl} alt="" width={54} height={54} unoptimized />
                ) : (
                  <BrandLogo size={54} />
                )}
              </div>
              <h1 className="modal-title">登录 {siteName}</h1>
              <p className="modal-desc">登录以使用知识库问答与检索质量分析</p>

              <form className="auth-form" noValidate aria-busy={verifying} onSubmit={handleVerify}>
                <div className="form-field">
                  <label className="form-label" htmlFor="authEmail">
                    邮箱
                  </label>
                  <input
                    ref={emailRef}
                    id="authEmail"
                    name="email"
                    size={1}
                    className="form-control"
                    type="email"
                    inputMode="email"
                    autoComplete="email"
                    maxLength={AUTH_EMAIL_MAX_LENGTH}
                    placeholder="name@company.com"
                    value={email}
                    disabled={verifying}
                    aria-invalid={feedback?.code === 'EMAIL_INVALID' ? true : undefined}
                    onChange={(event) => handleEmailChange(event.target.value)}
                  />
                </div>

                <div className="form-field">
                  <label className="form-label" htmlFor="authCode">
                    验证码
                  </label>
                  <div className="auth-code-wrap">
                    <input
                      ref={codeRef}
                      id="authCode"
                      name="code"
                      size={1}
                      className="form-control auth-code-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      maxLength={6}
                      placeholder="6 位验证码"
                      value={code}
                      disabled={verifying}
                      aria-invalid={feedback?.code === 'CODE_INVALID' ? true : undefined}
                      onChange={(event) => {
                        setCode(event.target.value.replace(/[^\d]/g, '').slice(0, 6));
                        if (feedback?.code === 'CODE_INVALID') {
                          setFeedback(null);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="auth-send-btn"
                      disabled={sending || verifying || resendLocked || suspended}
                      aria-label={resendLocked ? `${countdown} 秒后可重新发送验证码` : sendLabel}
                      onClick={() => void handleSendCode()}
                    >
                      {sendLabel}
                    </button>
                  </div>
                </div>

                {notice ? (
                  <div className="auth-notice" role="status">
                    {notice}
                  </div>
                ) : null}

                {suspended ? (
                  <div className="auth-suspended" role="alert" data-error-code="ACCOUNT_SUSPENDED">
                    <div className="auth-suspended-title">
                      <Icon name="alert-circle" size={15} />
                      <span>账号已停用</span>
                    </div>
                    <p>账号已被暂停，无法登录。请联系管理员恢复后再试。</p>
                    <button
                      type="button"
                      className="auth-switch-email"
                      onClick={resetForAnotherEmail}
                    >
                      使用其他邮箱
                    </button>
                  </div>
                ) : feedback ? (
                  <div className="auth-error" role="alert" data-error-code={feedback.code}>
                    {feedback.message}
                  </div>
                ) : null}

                <button
                  className="btn btn-primary auth-submit"
                  type="submit"
                  disabled={verifying || sending || suspended}
                >
                  {verifying ? '登录中…' : '登录'}
                </button>

                <div className="auth-agreement">
                  <input
                    ref={agreementRef}
                    id="authAgreement"
                    type="checkbox"
                    checked={agreementAccepted}
                    disabled={verifying}
                    aria-label="我已阅读并同意隐私政策和用户协议"
                    onChange={(event) => {
                      setAgreementAccepted(event.target.checked);
                      if (event.target.checked && feedback?.code === 'AGREEMENT_REQUIRED') {
                        setFeedback(null);
                      }
                    }}
                  />
                  <span>已阅读并同意</span>
                  <Link href={privacyHref}>《隐私政策》</Link>
                  <Link href={termsHref}>《用户协议》</Link>
                </div>
              </form>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
