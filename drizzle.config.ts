import { defineConfig } from 'drizzle-kit';

/**
 * Drizzle Kit configuration for schema diffing and SQL migration generation.
 *
 * Runtime migrations use `npm run db:migrate`, which validates the environment
 * and applies the committed SQL files through Drizzle's PostgreSQL migrator.
 * The placeholder URL is never used by offline `generate` commands.
 */
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/lib/db/schema/index.ts',
  out: './src/lib/db/migrations',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://ragbase:placeholder@127.0.0.1:5432/ragbase',
  },
  strict: true,
  verbose: true,
});
