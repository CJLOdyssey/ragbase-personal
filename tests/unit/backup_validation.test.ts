import { beforeAll, describe, expect, it } from 'vitest';
import { resetServerConfigCacheForTests } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import {
  createBackupDownloadSignature,
  decryptBackupPassword,
  decodeBackupFile,
  encryptBackupPassword,
  encryptBackupPayload,
  verifyBackupDownloadSignature,
} from '@/lib/backup/crypto';
import { makeValidDevEnv } from '../support/env_fixture';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  parseBackupPayloadBuffer,
  parseCreateBackupExportBody,
  parseImportBackupForm,
} from '@/lib/backup/validation';

beforeAll(() => {
  Object.assign(process.env, makeValidDevEnv());
  resetServerConfigCacheForTests();
});

function minimalPayload() {
  return {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exported_at: '2026-12-22T12:00:00.000Z',
    include_trash: false,
    data: {
      user_settings: {
        theme: 'light',
        font_size: 14,
        send_mode: 'enter',
        accent: 'indigo',
        reduce_motion: false,
        language: 'zh-CN',
        timezone: 'Asia/Shanghai',
        updated_at: '2026-12-22T12:00:00.000Z',
      },
      trash: null,
    },
  };
}

function expectCode(error: unknown, code: string): AppError {
  expect(error).toBeInstanceOf(AppError);
  expect((error as AppError).code).toBe(code);
  return error as AppError;
}

describe('backup export/import validation', () => {
  it('parses export bodies strictly and enforces password strength', () => {
    expect(parseCreateBackupExportBody({})).toEqual({
      encryption: 'none',
      password: null,
      include_trash: false,
    });
    expect(
      parseCreateBackupExportBody({
        encryption: 'aes256gcm',
        password: '12345678',
        include_trash: true,
      }),
    ).toEqual({
      encryption: 'aes256gcm',
      password: '12345678',
      include_trash: true,
    });

    expect(() => parseCreateBackupExportBody({ encryption: 'aes256gcm' })).toThrow(AppError);
    try {
      parseCreateBackupExportBody({ encryption: 'aes256gcm', password: '1234567' });
      throw new Error('expected weak password');
    } catch (error) {
      expectCode(error, 'BACKUP_PASSWORD_WEAK');
    }
    for (const invalid of [
      { encryption: 'rot13' },
      { encryption: 'none', include_trash: 'yes' },
      { encryption: 'none', password: '12345678' },
      { encryption: 'none', unknown: 1 },
      [],
    ]) {
      expect(() => parseCreateBackupExportBody(invalid)).toThrow(AppError);
    }
  });

  it('requires overwrite=true, rejects unknown multipart fields and weak passwords', async () => {
    const make = (fields: Record<string, string | File>) => {
      const form = new FormData();
      for (const [key, value] of Object.entries(fields)) {
        form.set(key, value);
      }
      return new Request('http://localhost:3000/api/v1/backups/import', {
        method: 'POST',
        body: form,
      });
    };
    const file = new File([Buffer.from(JSON.stringify(minimalPayload()))], 'backup.json', {
      type: 'application/json',
    });

    await expect(parseImportBackupForm(make({ file, overwrite: 'false' }))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });
    await expect(
      parseImportBackupForm(make({ file, overwrite: 'true', extra: 'x' })),
    ).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(
      parseImportBackupForm(make({ file, overwrite: 'true', password: '1234567' })),
    ).rejects.toMatchObject({ code: 'BACKUP_PASSWORD_WEAK' });
    await expect(parseImportBackupForm(make({ overwrite: 'true' }))).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
    });

    const parsed = await parseImportBackupForm(
      make({ file, overwrite: 'true', password: '12345678' }),
    );
    expect(parsed.overwrite).toBe(true);
    expect(parsed.password).toBe('12345678');
    expect(parsed.fileBuffer.byteLength).toBeGreaterThan(0);
  });

  it('validates payload structure, format and version', () => {
    const parsed = parseBackupPayloadBuffer(Buffer.from(JSON.stringify(minimalPayload())));
    expect(parsed.data.user_settings?.font_size).toBe(14);
    expect(parsed.data.trash).toBeNull();

    expect(() => parseBackupPayloadBuffer(Buffer.from('{bad json'))).toThrow(AppError);
    try {
      parseBackupPayloadBuffer(
        Buffer.from(
          JSON.stringify({
            ...minimalPayload(),
            format: 'other-backup',
          }),
        ),
      );
      throw new Error('expected invalid format');
    } catch (error) {
      expectCode(error, 'BACKUP_INVALID_FILE');
    }
    try {
      parseBackupPayloadBuffer(Buffer.from(JSON.stringify({ ...minimalPayload(), version: 1 })));
      throw new Error('expected unsupported version');
    } catch (error) {
      expectCode(error, 'BACKUP_INVALID_FILE');
    }
    try {
      parseBackupPayloadBuffer(
        Buffer.from(
          JSON.stringify({
            ...minimalPayload(),
            data: { ...minimalPayload().data, extra: [] },
          }),
        ),
      );
      throw new Error('expected unknown data field rejection');
    } catch (error) {
      expectCode(error, 'BACKUP_INVALID_FILE');
    }
  });

  it('rejects retired v1 full-data backups and active rows in the trash section', () => {
    const legacyV1 = {
      format: BACKUP_FORMAT,
      version: 1,
      exported_at: '2026-12-22T12:00:00.000Z',
      include_trash: false,
      data: {
        knowledge_bases: [],
        collections: [],
        documents: [],
        chunks: [],
        chat_sessions: [],
        chat_runs: [],
        memories: [],
        user_settings: null,
      },
    };
    try {
      parseBackupPayloadBuffer(Buffer.from(JSON.stringify(legacyV1)));
      throw new Error('expected v1 rejection');
    } catch (error) {
      expectCode(error, 'BACKUP_INVALID_FILE');
    }

    const activeTrash = {
      ...minimalPayload(),
      include_trash: true,
      data: {
        user_settings: null,
        trash: {
          knowledge_bases: [
            {
              id: '11111111-1111-4111-8111-111111111111',
              name: '未删除知识库',
              description: null,
              kb_type: 'dataset',
              status: 'active',
              settings_json: {},
              created_at: '2026-12-22T12:00:00.000Z',
              updated_at: '2026-12-22T12:00:00.000Z',
              deleted_at: null,
            },
          ],
          collections: [],
          documents: [],
          chunks: [],
          chat_sessions: [],
          chat_runs: [],
        },
      },
    };
    expect(() => parseBackupPayloadBuffer(Buffer.from(JSON.stringify(activeTrash)))).toThrow(
      AppError,
    );

    const missingTrash = { ...minimalPayload(), include_trash: true };
    expect(() => parseBackupPayloadBuffer(Buffer.from(JSON.stringify(missingTrash)))).toThrow(
      AppError,
    );
  });
});

describe('backup encryption and password protection', () => {
  it('encrypts with PBKDF2 600k + AES-256-GCM and decrypts only with the right password', async () => {
    const plaintext = Buffer.from(JSON.stringify(minimalPayload()), 'utf8');
    const encrypted = await encryptBackupPayload(plaintext, 'correct-horse');
    const envelope = JSON.parse(encrypted.toString('utf8')) as {
      format: string;
      encryption: string;
      kdf: { iterations: number; salt: string };
      cipher: string;
      iv: string;
      tag: string;
      ciphertext: string;
    };
    expect(envelope.format).toBe(BACKUP_FORMAT);
    expect(envelope.encryption).toBe('aes256gcm');
    expect(envelope.kdf.iterations).toBe(600_000);
    expect(envelope.kdf.salt.length).toBeGreaterThan(0);
    expect(envelope.cipher).toBe('aes-256-gcm');
    expect(envelope.ciphertext).not.toContain('Asia/Shanghai');

    const decoded = await decodeBackupFile(encrypted, 'correct-horse');
    expect(decoded.encryption).toBe('aes256gcm');
    expect(decoded.payload.data.user_settings?.timezone).toBe('Asia/Shanghai');

    try {
      await decodeBackupFile(encrypted, 'wrong-password');
      throw new Error('expected wrong password failure');
    } catch (error) {
      expectCode(error, 'BACKUP_DECRYPT_FAILED');
    }
    try {
      await decodeBackupFile(encrypted, null);
      throw new Error('expected missing password failure');
    } catch (error) {
      expectCode(error, 'BACKUP_DECRYPT_FAILED');
    }

    const tampered = Buffer.from(
      JSON.stringify({
        ...envelope,
        ciphertext: `${envelope.ciphertext.slice(0, -2)}AA`,
      }),
      'utf8',
    );
    try {
      await decodeBackupFile(tampered, 'correct-horse');
      throw new Error('expected tamper failure');
    } catch (error) {
      expectCode(error, 'BACKUP_DECRYPT_FAILED');
    }
  }, 30_000);

  it('supports plaintext backups and rejects mismatched passwords', async () => {
    const plaintext = Buffer.from(JSON.stringify(minimalPayload()), 'utf8');
    const decoded = await decodeBackupFile(plaintext, null);
    expect(decoded.encryption).toBe('none');
    expect(decoded.payload.format).toBe(BACKUP_FORMAT);
    await expect(decodeBackupFile(plaintext, 'unexpected')).rejects.toMatchObject({
      code: 'BACKUP_INVALID_FILE',
    });
  });

  it('protects queued worker passwords at rest and signs download tokens', () => {
    const envelope = encryptBackupPassword('correct-horse');
    expect(envelope).not.toContain('correct-horse');
    expect(decryptBackupPassword(envelope)).toBe('correct-horse');
    expect(() => decryptBackupPassword('v1.bad.envelope')).toThrow(AppError);

    const jobId = '11111111-1111-4111-8111-111111111111';
    const sig = createBackupDownloadSignature({ jobId, exp: 1_800_000_000, secret: 'secret' });
    expect(
      verifyBackupDownloadSignature({
        jobId,
        exp: 1_800_000_000,
        signature: sig,
        secret: 'secret',
      }),
    ).toBe(true);
    expect(
      verifyBackupDownloadSignature({
        jobId,
        exp: 1_800_000_001,
        signature: sig,
        secret: 'secret',
      }),
    ).toBe(false);
    expect(
      verifyBackupDownloadSignature({ jobId, exp: 1_800_000_000, signature: sig, secret: 'other' }),
    ).toBe(false);
  });
});
