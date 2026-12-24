import 'server-only';
import nodemailer from 'nodemailer';
import type { ServerConfig } from '@/lib/config/schema';
import { AppError } from '@/lib/errors/app_error';

export type OtpPurpose = 'login' | 'register' | 'reset_password' | 'delete_account';

export interface OtpMailInput {
  to: string;
  code: string;
  purpose: OtpPurpose;
}

export interface OtpMailer {
  sendOtp(input: OtpMailInput): Promise<void>;
}

export interface SmtpTransportOptions {
  host: string;
  port: number;
  secure: boolean;
  auth: { user: string; pass: string };
}

export interface SmtpTransportLike {
  sendMail(message: unknown): Promise<unknown>;
}

export type SmtpTransportFactory = (options: SmtpTransportOptions) => SmtpTransportLike;

const SMTP_FAILED_MESSAGE = '验证码邮件发送失败，请稍后重试';

function smtpFailure(cause?: unknown): AppError {
  return new AppError({
    code: 'AUTH_SMTP_FAILED',
    message: SMTP_FAILED_MESSAGE,
    status: 503,
    ...(cause === undefined ? {} : { cause }),
  });
}

/** Builds the plain-text OTP email without exposing transport details. */
export function buildOtpMailMessage(input: {
  to: string;
  code: string;
  purpose: OtpPurpose;
  appName: string;
  from: string;
}) {
  const subjects: Record<OtpPurpose, string> = {
    login: `【${input.appName}】登录验证码`,
    register: `【${input.appName}】注册验证码`,
    reset_password: `【${input.appName}】重置登录密码验证码`,
    delete_account: `【${input.appName}】注销账号确认验证码`,
  };
  const texts: Record<OtpPurpose, string> = {
    login: `你正在登录 ${input.appName}，登录验证码是：${input.code}，10 分钟内有效。请勿将验证码告诉他人。`,
    register: `你正在注册 ${input.appName} 账号，注册验证码是：${input.code}，10 分钟内有效。请勿将验证码告诉他人。`,
    reset_password: `你正在重置 ${input.appName} 登录密码，验证码是：${input.code}，10 分钟内有效。如非本人操作，请忽略本邮件。`,
    delete_account: `你正在注销 ${input.appName} 账号，确认验证码是：${input.code}，10 分钟内有效。如非本人操作，请忽略本邮件。`,
  };
  const subject = subjects[input.purpose];
  const text = texts[input.purpose];
  return {
    from: input.from,
    to: input.to,
    subject,
    text,
  };
}

/**
 * Creates the Aliyun SMTP adapter.
 *
 * Missing SMTP configuration or transport failures always raise
 * `AUTH_SMTP_FAILED`; the adapter never reports a fake successful send.
 */
export function createOtpMailer(
  smtp: ServerConfig['smtp'],
  appName: string,
  transportFactory: SmtpTransportFactory = (options) =>
    nodemailer.createTransport({
      ...options,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    }),
): OtpMailer {
  if (!smtp.configured || !smtp.host || !smtp.user || !smtp.password || !smtp.mailFrom) {
    return {
      async sendOtp(): Promise<void> {
        throw smtpFailure();
      },
    };
  }

  const host = smtp.host;
  const port = smtp.port;
  const secure = smtp.secure;
  const user = smtp.user;
  const password = smtp.password;
  const mailFrom = smtp.mailFrom;
  const transport = transportFactory({
    host,
    port,
    secure,
    auth: { user, pass: password },
  });

  return {
    async sendOtp(input: OtpMailInput): Promise<void> {
      const message = buildOtpMailMessage({
        to: input.to,
        code: input.code,
        purpose: input.purpose,
        appName,
        from: mailFrom,
      });
      let info: unknown;
      try {
        info = await transport.sendMail(message);
      } catch (error) {
        throw smtpFailure(error);
      }
      if (info && typeof info === 'object') {
        const result = info as { accepted?: unknown; rejected?: unknown };
        if (
          Array.isArray(result.accepted) &&
          result.accepted.length === 0 &&
          Array.isArray(result.rejected) &&
          result.rejected.length > 0
        ) {
          throw smtpFailure();
        }
      }
    },
  };
}
