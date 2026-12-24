import { describe, expect, it } from 'vitest';
import type { ServerConfig } from '@/lib/config/schema';
import {
  buildOtpMailMessage,
  createOtpMailer,
  type SmtpTransportOptions,
} from '@/lib/auth/smtp_mailer';

const CONFIGURED_SMTP: ServerConfig['smtp'] = {
  configured: true,
  host: 'smtp.example.test',
  port: 465,
  secure: true,
  user: 'smtp-user@example.test',
  password: 'synthetic_smtp_password',
  mailFrom: 'RagBase <no-reply@example.test>',
};

const UNCONFIGURED_SMTP: ServerConfig['smtp'] = {
  configured: false,
  host: '',
  port: 465,
  secure: true,
  user: '',
  password: '',
  mailFrom: '',
};

describe('SMTP OTP mailer', () => {
  it('builds distinct login and delete-account plain-text messages', () => {
    const login = buildOtpMailMessage({
      to: 'user@example.test',
      code: '123456',
      purpose: 'login',
      appName: 'RagBase',
      from: 'no-reply@example.test',
    });
    expect(login.subject).toContain('登录验证码');
    expect(login.text).toContain('123456');
    expect(login.text).toContain('10 分钟');

    const deletion = buildOtpMailMessage({
      to: 'user@example.test',
      code: '654321',
      purpose: 'delete_account',
      appName: 'RagBase',
      from: 'no-reply@example.test',
    });
    expect(deletion.subject).toContain('注销账号确认验证码');
    expect(deletion.text).toContain('654321');
    expect(deletion.text).not.toBe(login.text);

    const register = buildOtpMailMessage({
      to: 'new@example.test',
      code: '112233',
      purpose: 'register',
      appName: 'RagBase',
      from: 'no-reply@example.test',
    });
    expect(register.subject).toContain('注册验证码');
    expect(register.text).toContain('112233');
    expect(register.text).toContain('10 分钟');
    expect(register.text).not.toBe(login.text);

    const reset = buildOtpMailMessage({
      to: 'user@example.test',
      code: '445566',
      purpose: 'reset_password',
      appName: 'RagBase',
      from: 'no-reply@example.test',
    });
    expect(reset.subject).toContain('重置登录密码验证码');
    expect(reset.text).toContain('445566');
    expect(reset.text).not.toBe(login.text);
    expect(reset.text).not.toBe(register.text);
    expect(new Set([login.subject, deletion.subject, register.subject, reset.subject]).size).toBe(
      4,
    );
  });

  it('fails explicitly when SMTP is not configured instead of faking delivery', async () => {
    let factoryCalled = false;
    const mailer = createOtpMailer(UNCONFIGURED_SMTP, 'RagBase', () => {
      factoryCalled = true;
      return { sendMail: async () => ({ accepted: ['user@example.test'] }) };
    });

    await expect(
      mailer.sendOtp({ to: 'user@example.test', code: '123456', purpose: 'login' }),
    ).rejects.toMatchObject({ code: 'AUTH_SMTP_FAILED', status: 503 });
    expect(factoryCalled).toBe(false);
  });

  it('passes configured transport options and sends the OTP message', async () => {
    let capturedOptions: SmtpTransportOptions | undefined;
    let capturedMessage: Record<string, unknown> | undefined;
    const mailer = createOtpMailer(CONFIGURED_SMTP, 'RagBase', (options) => {
      capturedOptions = options;
      return {
        sendMail: async (message: unknown) => {
          capturedMessage = message as Record<string, unknown>;
          return { accepted: ['user@example.test'], rejected: [] };
        },
      };
    });

    await mailer.sendOtp({ to: 'user@example.test', code: '123456', purpose: 'login' });

    expect(capturedOptions).toEqual({
      host: 'smtp.example.test',
      port: 465,
      secure: true,
      auth: { user: 'smtp-user@example.test', pass: 'synthetic_smtp_password' },
    });
    expect(capturedMessage).toMatchObject({
      from: CONFIGURED_SMTP.mailFrom,
      to: 'user@example.test',
    });
    expect(String(capturedMessage?.text)).toContain('123456');
  });

  it('maps transport errors and fully rejected recipients to AUTH_SMTP_FAILED', async () => {
    const failingMailer = createOtpMailer(CONFIGURED_SMTP, 'RagBase', () => ({
      sendMail: async () => {
        throw new Error('smtp password synthetic_smtp_password rejected');
      },
    }));
    await expect(
      failingMailer.sendOtp({ to: 'user@example.test', code: '123456', purpose: 'login' }),
    ).rejects.toMatchObject({
      code: 'AUTH_SMTP_FAILED',
      status: 503,
      message: '验证码邮件发送失败，请稍后重试',
    });

    const rejectedMailer = createOtpMailer(CONFIGURED_SMTP, 'RagBase', () => ({
      sendMail: async () => ({ accepted: [], rejected: ['user@example.test'] }),
    }));
    await expect(
      rejectedMailer.sendOtp({ to: 'user@example.test', code: '123456', purpose: 'login' }),
    ).rejects.toMatchObject({ code: 'AUTH_SMTP_FAILED', status: 503 });
  });
});
