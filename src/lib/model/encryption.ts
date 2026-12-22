import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';

const CIPHER_VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const AAD = Buffer.from('ragbase:model_api_key:v1', 'utf8');
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

function encryptionFailed(): AppError {
  return new AppError({
    code: 'ENCRYPTION_FAILED',
    message: '密钥加解密失败，请检查加密配置',
    status: 500,
  });
}

function decodeMasterKey(masterKeyBase64: string): Buffer {
  const value = masterKeyBase64.trim();
  if (value.length === 0 || value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    throw encryptionFailed();
  }
  const key = Buffer.from(value, 'base64');
  if (key.length !== KEY_BYTES) {
    throw encryptionFailed();
  }
  return key;
}

function resolveMasterKey(masterKeyBase64?: string): Buffer {
  return decodeMasterKey(masterKeyBase64 ?? getServerConfig().appEncryptionKey);
}

/**
 * Encrypts a user model API key with AES-256-GCM and a random 96-bit IV.
 *
 * The stored envelope is `v1.<iv>.<tag>.<ciphertext>` using base64url parts.
 * A fresh IV is generated on every call; callers must never log the plaintext
 * key or the resulting ciphertext.
 */
export function encryptApiKey(apiKey: string, masterKeyBase64?: string): string {
  const key = resolveMasterKey(masterKeyBase64);
  try {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(AAD);
    const ciphertext = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    if (tag.length !== TAG_BYTES) {
      throw new Error('Unexpected authentication tag length');
    }
    return [
      CIPHER_VERSION,
      iv.toString('base64url'),
      tag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  } catch {
    throw encryptionFailed();
  }
}

/**
 * Decrypts and authenticates a stored model API key envelope.
 *
 * Any malformed envelope, wrong master key or tampered ciphertext raises the
 * public `ENCRYPTION_FAILED` error without exposing key material.
 */
export function decryptApiKey(ciphertext: string, masterKeyBase64?: string): string {
  const key = resolveMasterKey(masterKeyBase64);
  const parts = ciphertext.split('.');
  if (parts.length !== 4 || parts[0] !== CIPHER_VERSION) {
    throw encryptionFailed();
  }
  try {
    const iv = Buffer.from(parts[1] as string, 'base64url');
    const tag = Buffer.from(parts[2] as string, 'base64url');
    const encrypted = Buffer.from(parts[3] as string, 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || encrypted.length === 0) {
      throw new Error('Malformed encrypted envelope');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(AAD);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    throw encryptionFailed();
  }
}

/** Returns only the final four characters of a validated API key for display. */
export function getApiKeyLast4(apiKey: string): string {
  return apiKey.slice(-4);
}
