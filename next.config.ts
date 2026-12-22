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
