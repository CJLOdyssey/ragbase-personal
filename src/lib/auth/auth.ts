import 'server-only';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { emailOTP } from 'better-auth/plugins/email-otp';
import type { ServerConfig } from '@/lib/config/schema';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { accounts, sessions, users, verifications } from '@/lib/db/schema';
import { hmacSha256Hex } from './crypto';
import { createOtpMailer } from './smtp_mailer';

export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
export const SESSION_RENEW_AGE_SECONDS = 23 * 24 * 60 * 60;

export type AuthInstance = ReturnType<typeof createAuth>;

/**
 * Builds the Better Auth instance used by API routes.
 *
 * Better Auth's own HTTP logger is disabled so authentication failures cannot
 * bypass our structured, redacted logging pipeline. Better Auth HTTP endpoints
 * are not mounted; only the application's `/api/v1/auth/*` routes call it.
 */
export function createAuth(config: ServerConfig) {
  const secret = config.sessionSecret;
  const db = getDb();

  return betterAuth({
    appName: config.appName,
    baseURL: config.publicBaseUrl,
    secret,
    trustedOrigins: [new URL(config.publicBaseUrl).origin],
    logger: { disabled: true },
    database: drizzleAdapter(db, {
      provider: 'pg',
      usePlural: true,
      schema: {
        users,
        sessions,
        accounts,
        verifications,
      },
    }),
    user: {
      fields: {
        name: 'displayName',
      },
    },
    session: {
      expiresIn: SESSION_TTL_SECONDS,
      updateAge: SESSION_RENEW_AGE_SECONDS,
    },
    advanced: {
      database: {
        generateId: 'uuid',
      },
      // We keep the API contract cookie name `session` in every environment
      // and enforce the Secure attribute explicitly below.
      useSecureCookies: false,
      cookiePrefix: '',
      defaultCookieAttributes: {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
      },
      cookies: {
        session_token: {
          name: 'session',
          attributes: {
            httpOnly: true,
            secure: true,
            sameSite: 'lax',
            path: '/',
          },
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      autoSignIn: false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      requireEmailVerification: false,
      revokeSessionsOnPasswordReset: true,
    },
    plugins: [
      emailOTP({
        disableSignUp: true,
        otpLength: 6,
        expiresIn: 600,
        allowedAttempts: 5,
        storeOTP: {
          hash: async (otp) => hmacSha256Hex(otp, secret),
        },
        sendVerificationOTP: async () => {
          // The public route uses createVerificationOTP + explicit SMTP delivery
          // so transport failures cannot be swallowed by background execution.
          throw new Error('Direct emailOTP sending is disabled');
        },
      }),
    ],
  });
}

let authInstance: AuthInstance | undefined;
let otpMailerInstance: ReturnType<typeof createOtpMailer> | undefined;

/** Returns the process-wide Better Auth instance. */
export function getAuth(): AuthInstance {
  if (!authInstance) {
    authInstance = createAuth(getServerConfig());
  }
  return authInstance;
}

/** Returns the configured SMTP mailer shared by login and deletion codes. */
export function getOtpMailer() {
  if (!otpMailerInstance) {
    const config = getServerConfig();
    otpMailerInstance = createOtpMailer(config.smtp, config.appName);
  }
  return otpMailerInstance;
}

/** Clears cached auth/mailer instances; intended only for isolated tests. */
export function resetAuthForTests(): void {
  authInstance = undefined;
  otpMailerInstance = undefined;
}
