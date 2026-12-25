import type { NextConfig } from 'next';
import { PHASE_PRODUCTION_SERVER } from 'next/constants';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseServerEnv } from './src/lib/config/schema';

/**
 * Loads local development secrets only outside production and validates the
 * environment before `next start` accepts traffic. Production config is
 * injected by the process environment, never by repository env files.
 */
export default function createNextConfig(phase: string): NextConfig {
  const localEnvFile = resolve(process.cwd(), 'config/.env.local');
  if (process.env.NODE_ENV !== 'production' && existsSync(localEnvFile)) {
    process.loadEnvFile(localEnvFile);
  }

  if (phase === PHASE_PRODUCTION_SERVER) {
    parseServerEnv(process.env);
  }

  return {
    reactStrictMode: true,
    poweredByHeader: false,
    async headers() {
      // 2026 版基线安全头：先覆盖通用硬化项，CSP 采用保守白名单，
      // 待引入 nonce 中间件后再收紧 script-src。
      const securityHeaders = [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        {
          key: 'Permissions-Policy',
          value: 'camera=(), microphone=(), geolocation=(), payment=()',
        },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        {
          key: 'Content-Security-Policy',
          value: [
            "default-src 'self'",
            "script-src 'self' 'unsafe-inline'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob:",
            "font-src 'self' data:",
            "connect-src 'self'",
            "frame-ancestors 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "object-src 'none'",
          ].join('; '),
        },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
      ];
      return [{ source: '/:path*', headers: securityHeaders }];
    },
    async redirects() {
      return [
        { source: '/models', destination: '/ai-services', permanent: false },
        { source: '/settings/ai', destination: '/ai-services', permanent: false },
        { source: '/trash', destination: '/settings/data', permanent: false },
        { source: '/memories', destination: '/settings/memory', permanent: false },
      ];
    },
  };
}
