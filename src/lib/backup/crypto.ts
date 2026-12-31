import 'server-only';
import {
  createCipheriv,
  createDecipheriv,
  pbkdf2 as pbkdf2Callback,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { promisify } from 'node:util';
import { hmacSha256Hex } from '@/lib/auth/crypto';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';
import {
  BACKUP_FORMAT,
  BACKUP_VERSION,
  backupInvalidFile,
  parseBackupPayloadBuffer,
  parseEncryptedBackupEnvelope,
  type BackupEncryption,
  type BackupPayload,
  type BackupSecretEnvelope,
} from './validation';

const pbkdf2 = promisify(pbkdf2Callback);

export const BACKUP_KDF_ITERATIONS = 600_000;
const BACKUP_SALT_BYTES = 16;
const BACKUP_IV_BYTES = 12;
const BACKUP_TAG_BYTES = 16;
const BACKUP_KEY_BYTES = 32;
const BACKUP_AAD = Buffer.from(`ragbase:backup:v${BACKUP_VERSION}`, 'utf8');
const PASSWORD_ENVELOPE_VERSION = 'v1';
const PASSWORD_ENVELOPE_AAD = Buffer.from('ragbase:backup_password:v1', 'utf8');

function decryptFailed(message = '备份密码错误或密文校验失败'): AppError {
  return new AppError({
    code: 'BACKUP_DECRYPT_FAILED',
    message,
    status: 400,
  });
}

function secretEncryptionFailed(): AppError {
  return new AppError({
    code: 'ENCRYPTION_FAILED',
    message: '备份密码保护失败，请检查加密配置',
    status: 500,
  });
}

async function deriveBackupKey(password: string, salt: Buffer): Promise<Buffer> {
  return (await pbkdf2(
    password,
    salt,
    BACKUP_KDF_ITERATIONS,
    BACKUP_KEY_BYTES,
    'sha256',
  )) as Buffer;
}

/**
 * Encrypts a canonical backup payload with PBKDF2-HMAC-SHA256 (600k iterations)
 * and AES-256-GCM. Returns a JSON envelope containing only metadata and base64url
 * ciphertext material.
 */
export async function encryptBackupPayload(
  payloadBuffer: Buffer,
  password: string,
): Promise<Buffer> {
  const salt = randomBytes(BACKUP_SALT_BYTES);
  const iv = randomBytes(BACKUP_IV_BYTES);
  const key = await deriveBackupKey(password, salt);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(BACKUP_AAD);
  const ciphertext = Buffer.concat([cipher.update(payloadBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  const envelope: BackupSecretEnvelope = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    encryption: 'aes256gcm',
    kdf: {
      name: 'pbkdf2-sha256',
      iterations: BACKUP_KDF_ITERATIONS,
      salt: salt.toString('base64url'),
    },
    cipher: 'aes-256-gcm',
    iv: iv.toString('base64url'),
    tag: tag.toString('base64url'),
    ciphertext: ciphertext.toString('base64url'),
  };
  return Buffer.from(JSON.stringify(envelope), 'utf8');
}

/**
 * Decodes either a plaintext backup JSON file or an encrypted envelope.
 * Wrong passwords/tampered ciphertext map to BACKUP_DECRYPT_FAILED; malformed
 * files or unsupported formats map to BACKUP_INVALID_FILE.
 */
export async function decodeBackupFile(
  fileBuffer: Buffer,
  password: string | null,
): Promise<{ payload: BackupPayload; encryption: BackupEncryption }> {
  let raw: unknown;
  try {
    raw = JSON.parse(fileBuffer.toString('utf8')) as unknown;
  } catch {
    throw backupInvalidFile('备份文件不是有效的 JSON');
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw backupInvalidFile();
  }
  const record = raw as Record<string, unknown>;
  if (record.format !== BACKUP_FORMAT) {
    throw backupInvalidFile('备份文件格式标识不受支持');
  }
  if (record.version !== BACKUP_VERSION) {
    throw backupInvalidFile('备份文件版本不受支持');
  }
  if (record.encryption === 'aes256gcm') {
    const envelope = parseEncryptedBackupEnvelope(record);
    if (!envelope) {
      throw backupInvalidFile();
    }
    if (!password) {
      throw decryptFailed('加密备份需要提供密码');
    }
    let salt: Buffer;
    let iv: Buffer;
    let tag: Buffer;
    let ciphertext: Buffer;
    try {
      salt = Buffer.from(envelope.kdf.salt, 'base64url');
      iv = Buffer.from(envelope.iv, 'base64url');
      tag = Buffer.from(envelope.tag, 'base64url');
      ciphertext = Buffer.from(envelope.ciphertext, 'base64url');
    } catch {
      throw backupInvalidFile('加密备份封装格式无效');
    }
    if (
      salt.length !== BACKUP_SALT_BYTES ||
      iv.length !== BACKUP_IV_BYTES ||
      tag.length !== BACKUP_TAG_BYTES ||
      ciphertext.length === 0
    ) {
      throw backupInvalidFile('加密备份封装格式无效');
    }
    const key = await deriveBackupKey(password, salt);
    let plaintext: Buffer;
    try {
      const decipher = createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(BACKUP_AAD);
      decipher.setAuthTag(tag);
      plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch {
      throw decryptFailed();
    }
    return { payload: parseBackupPayloadBuffer(plaintext), encryption: 'aes256gcm' };
  }
  if (record.encryption !== undefined && record.encryption !== 'none') {
    throw backupInvalidFile('备份文件加密方式不受支持');
  }
  if (password) {
    throw backupInvalidFile('未加密备份不应提供密码');
  }
  return { payload: parseBackupPayloadBuffer(fileBuffer), encryption: 'none' };
}

function decodeMasterKey(): Buffer {
  const raw = getServerConfig().appEncryptionKey.trim();
  const key = Buffer.from(raw, 'base64');
  if (key.length !== BACKUP_KEY_BYTES) {
    throw secretEncryptionFailed();
  }
  return key;
}

/** Protects an export/import password at rest for asynchronous workers. */
export function encryptBackupPassword(password: string): string {
  try {
    const key = decodeMasterKey();
    const iv = randomBytes(BACKUP_IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(PASSWORD_ENVELOPE_AAD);
    const ciphertext = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return [
      PASSWORD_ENVELOPE_VERSION,
      iv.toString('base64url'),
      tag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  } catch (error) {
    if (error instanceof AppError) {
      throw error;
    }
    throw secretEncryptionFailed();
  }
}

/** Unwraps a worker-only password envelope; callers must never log the result. */
export function decryptBackupPassword(envelope: string): string {
  try {
    const key = decodeMasterKey();
    const parts = envelope.split('.');
    if (parts.length !== 4 || parts[0] !== PASSWORD_ENVELOPE_VERSION) {
      throw new Error('Malformed backup password envelope');
    }
    const iv = Buffer.from(parts[1] as string, 'base64url');
    const tag = Buffer.from(parts[2] as string, 'base64url');
    const ciphertext = Buffer.from(parts[3] as string, 'base64url');
    if (iv.length !== BACKUP_IV_BYTES || tag.length !== BACKUP_TAG_BYTES) {
      throw new Error('Malformed backup password envelope');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(PASSWORD_ENVELOPE_AAD);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw secretEncryptionFailed();
  }
}

/** Signs a short-lived backup download token bound to one backup job and expiry. */
export function createBackupDownloadSignature(input: {
  jobId: string;
  exp: number;
  secret: string;
}): string {
  return hmacSha256Hex(`${input.jobId}:${input.exp}`, input.secret);
}

/** Verifies a download signature using timing-safe comparison. */
export function verifyBackupDownloadSignature(input: {
  jobId: string;
  exp: number;
  signature: string;
  secret: string;
}): boolean {
  const expected = createBackupDownloadSignature(input);
  const left = Buffer.from(expected, 'utf8');
  const right = Buffer.from(input.signature, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
