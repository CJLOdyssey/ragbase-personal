/**
 * Re-encrypts stored model API keys under the current primary master key.
 *
 * Rotation procedure (no downtime, no data loss):
 *   1. Generate a new 32-byte key and publish it as APP_ENCRYPTION_KEY with a
 *      NEW APP_ENCRYPTION_KEY_ID (for example `k2`).
 *   2. Append the retired key to APP_ENCRYPTION_PREVIOUS_KEYS as
 *      `k1:<base64>`. Deploy/restart the web, worker and cleanup processes.
 *   3. Run `npx tsx scripts/rotate_model_keys.ts` (dry run by default), then
 *      `npx tsx scripts/rotate_model_keys.ts --apply`.
 *   4. After the script reports zero rows left on retired keys, remove the
 *      retired key from APP_ENCRYPTION_PREVIOUS_KEYS.
 *
 * The script is idempotent: rows already wrapped with the primary key id are
 * skipped, and it never logs plaintext keys or ciphertext.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { and, eq, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../src/lib/db/schema';
import { modelServices } from '../src/lib/db/schema';
import { parseServerEnv } from '../src/lib/config/schema';
import {
  decryptApiKey,
  encryptApiKey,
  readEnvelopeKeyId,
  resolveMasterKeyRing,
} from '../src/lib/model/encryption';

const envFile = process.env.CONFIG_ENV_FILE
  ? resolve(process.cwd(), process.env.CONFIG_ENV_FILE)
  : resolve(process.cwd(), 'config/.env.local');

if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const apply = process.argv.includes('--apply');

let pool: Pool | undefined;
try {
  const config = parseServerEnv(process.env);
  const ring = resolveMasterKeyRing();
  pool = new Pool({ connectionString: config.databaseUrl });
  const db = drizzle(pool, { schema });

  {
    const rows = await db
      .select({
        id: modelServices.id,
        userId: modelServices.userId,
        displayName: modelServices.displayName,
        apiKeyCiphertext: modelServices.apiKeyCiphertext,
      })
      .from(modelServices)
      .where(isNull(modelServices.deletedAt));

    let alreadyPrimary = 0;
    let rotated = 0;
    let unreadable = 0;

    for (const row of rows) {
      const keyId = readEnvelopeKeyId(row.apiKeyCiphertext);
      if (keyId === ring.primaryKeyId) {
        alreadyPrimary += 1;
        continue;
      }
      let plaintext: string;
      try {
        plaintext = decryptApiKey(row.apiKeyCiphertext, ring);
      } catch {
        unreadable += 1;
        process.stderr.write(
          `unreadable service=${row.id} label=${row.displayName} action=reenter_api_key\n`,
        );
        continue;
      }
      if (!apply) {
        rotated += 1;
        continue;
      }
      const reencrypted = encryptApiKey(plaintext, ring);
      await db
        .update(modelServices)
        .set({ apiKeyCiphertext: reencrypted, updatedAt: new Date() })
        .where(and(eq(modelServices.id, row.id), eq(modelServices.userId, row.userId)));
      rotated += 1;
    }

    process.stdout.write(
      [
        `rotate_model_keys mode=${apply ? 'apply' : 'dry-run'}`,
        `primary_key_id=${ring.primaryKeyId}`,
        `previous_key_ids=${[...ring.previousKeys.keys()].join(',') || 'none'}`,
        `scanned=${rows.length}`,
        `already_primary=${alreadyPrimary}`,
        `${apply ? 'reencrypted' : 'pending_reencrypt'}=${rotated}`,
        `unreadable=${unreadable}`,
        '',
      ].join(' '),
    );

    if (unreadable > 0) {
      process.stdout.write(
        'unreadable rows need the owner to re-enter the API key; re-encryption cannot recover a lost master key\n',
      );
      process.exitCode = 3;
    }
  }
} catch (error) {
  process.stderr.write(
    `rotate_model_keys failed: ${error instanceof Error ? error.message : 'unexpected error'}\n`,
  );
  process.exitCode = 1;
} finally {
  await pool?.end().catch(() => {});
}
