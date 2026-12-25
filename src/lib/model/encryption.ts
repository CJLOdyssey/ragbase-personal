import 'server-only';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { getServerConfig } from '@/lib/config/server';
import { AppError } from '@/lib/errors/app_error';

/**
 * Envelope encryption for model API keys.
 *
 * Ciphertext format (v2, current):
 *   `v2.<keyId>.<iv>.<tag>.<ciphertext>` — base64url parts, AES-256-GCM.
 *
 * Legacy format (v1, decrypt-only) has no key id because the deployment used a
 * single master key without versioning:
 *   `v1.<iv>.<tag>.<ciphertext>`.
 *
 * Key rotation is a two-step operation: publish the new key as
 * `APP_ENCRYPTION_KEY` + `APP_ENCRYPTION_KEY_ID`, move the retired key into
 * `APP_ENCRYPTION_PREVIOUS_KEYS`, then run `scripts/rotate_model_keys.ts` to
 * re-encrypt stored rows under the new key. Every ciphertext carries the key id
 * it was wrapped with, so rotation never breaks existing rows.
 */
const CIPHER_VERSION_V1 = 'v1';
const CIPHER_VERSION_V2 = 'v2';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;
const KEY_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,15}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const AAD_PREFIX = 'ragbase:model_api_key';

export interface MasterKeyRing {
  primaryKeyId: string;
  primaryKey: Buffer;
  previousKeys: Map<string, Buffer>;
}

function encryptionMisconfigured(): AppError {
  return new AppError({
    code: 'ENCRYPTION_FAILED',
    message: '服务端加密配置异常，暂时无法保存密钥，请联系管理员',
    status: 500,
    details: { retryable: false, action: 'contact_admin' },
  });
}

/**
 * Raised when stored ciphertext cannot be opened with the configured key ring
 * (retired key removed, wrong deployment key, tampered envelope).
 *
 * The public message stays actionable for the account owner and never exposes
 * key material, key ids or configuration names; operators get the real reason
 * through the correlated log event.
 */
function credentialUnavailable(): AppError {
  return new AppError({
    code: 'MODEL_CREDENTIAL_UNAVAILABLE',
    message: '模型服务凭据不可用，请在模型服务中重新填写 API Key',
    status: 503,
    details: { retryable: false, action: 'reenter_api_key' },
  });
}

function decodeMasterKey(masterKeyBase64: string): Buffer | undefined {
  const value = masterKeyBase64.trim();
  if (value.length === 0 || value.length % 4 !== 0 || !BASE64_PATTERN.test(value)) {
    return undefined;
  }
  const key = Buffer.from(value, 'base64');
  if (key.length !== KEY_BYTES || key.toString('base64') !== value) {
    return undefined;
  }
  return key;
}

function decodeKeyId(keyId: string): string | undefined {
  const value = keyId.trim();
  return KEY_ID_PATTERN.test(value) ? value : undefined;
}

/** Explicit master key argument used by tooling and tests. */
export type MasterKeyInput = MasterKeyRing | string;

function normalizeKeyInput(input: MasterKeyInput | undefined): MasterKeyRing | string | undefined {
  return input;
}

/** Resolves the configured key ring, throwing a user-safe error on misconfiguration. */
export function resolveMasterKeyRing(override?: MasterKeyInput): MasterKeyRing {
  if (typeof override === 'string') {
    const key = decodeMasterKey(override);
    if (!key) {
      throw encryptionMisconfigured();
    }
    return { primaryKeyId: 'k1', primaryKey: key, previousKeys: new Map<string, Buffer>() };
  }
  if (override) {
    return override;
  }
  const config = getServerConfig();
  const primaryKey = decodeMasterKey(config.appEncryptionKey);
  const primaryKeyId = decodeKeyId(config.appEncryptionKeyId ?? 'k1');
  if (!primaryKey || !primaryKeyId) {
    throw encryptionMisconfigured();
  }
  const previousKeys = new Map<string, Buffer>();
  for (const [keyId, base64] of config.appEncryptionPreviousKeys ?? []) {
    const decodedId = decodeKeyId(keyId);
    const decodedKey = decodeMasterKey(base64);
    if (decodedId && decodedKey && decodedId !== primaryKeyId) {
      previousKeys.set(decodedId, decodedKey);
    }
  }
  return { primaryKeyId, primaryKey, previousKeys };
}

function buildAad(keyId: string): Buffer {
  return Buffer.from(`${AAD_PREFIX}:${CIPHER_VERSION_V2}:${keyId}`, 'utf8');
}

const LEGACY_AAD = Buffer.from(`${AAD_PREFIX}:${CIPHER_VERSION_V1}`, 'utf8');

/**
 * Encrypts a model API key with AES-256-GCM under the primary master key.
 *
 * The envelope records the key id so `decryptApiKey` can pick the right key
 * after a rotation. A fresh 96-bit IV is generated on every call; plaintext and
 * ciphertext must never be logged.
 */
export function encryptApiKey(apiKey: string, keyRing?: MasterKeyInput): string {
  const ring = resolveMasterKeyRing(normalizeKeyInput(keyRing));
  try {
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', ring.primaryKey, iv);
    cipher.setAAD(buildAad(ring.primaryKeyId));
    const ciphertext = Buffer.concat([cipher.update(apiKey, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    if (tag.length !== TAG_BYTES) {
      throw new Error('Unexpected authentication tag length');
    }
    return [
      CIPHER_VERSION_V2,
      ring.primaryKeyId,
      iv.toString('base64url'),
      tag.toString('base64url'),
      ciphertext.toString('base64url'),
    ].join('.');
  } catch {
    throw encryptionMisconfigured();
  }
}

/** Returns the key id that wrapped a stored envelope, or `null` for v1/unknown. */
export function readEnvelopeKeyId(ciphertext: string): string | null {
  const parts = ciphertext.split('.');
  if (parts[0] !== CIPHER_VERSION_V2 || parts.length !== 5) {
    return null;
  }
  return decodeKeyId(parts[1] as string) ?? null;
}

function selectKey(ring: MasterKeyRing, keyId: string | null): Buffer | undefined {
  if (keyId === null) {
    return undefined;
  }
  if (keyId === ring.primaryKeyId) {
    return ring.primaryKey;
  }
  return ring.previousKeys.get(keyId);
}

function open(options: {
  key: Buffer;
  iv: Buffer;
  tag: Buffer;
  encrypted: Buffer;
  aad: Buffer;
}): string | undefined {
  try {
    const decipher = createDecipheriv('aes-256-gcm', options.key, options.iv);
    decipher.setAAD(options.aad);
    decipher.setAuthTag(options.tag);
    const plaintext = Buffer.concat([decipher.update(options.encrypted), decipher.final()]);
    const value = plaintext.toString('utf8');
    return value.length > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Decrypts and authenticates a stored model API key envelope.
 *
 * v2 envelopes are opened with the key named inside them (primary or any
 * previous key). Legacy v1 envelopes are tried against the whole key ring so a
 * rotation does not orphan rows written before versioning existed.
 */
export function decryptApiKey(ciphertext: string, keyRing?: MasterKeyInput): string {
  const ring = resolveMasterKeyRing(normalizeKeyInput(keyRing));
  const parts = ciphertext.split('.');

  if (parts[0] === CIPHER_VERSION_V2) {
    if (parts.length !== 5) {
      throw credentialUnavailable();
    }
    const keyId = decodeKeyId(parts[1] as string) ?? null;
    const key = selectKey(ring, keyId);
    if (!keyId || !key) {
      throw credentialUnavailable();
    }
    const iv = Buffer.from(parts[2] as string, 'base64url');
    const tag = Buffer.from(parts[3] as string, 'base64url');
    const encrypted = Buffer.from(parts[4] as string, 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || encrypted.length === 0) {
      throw credentialUnavailable();
    }
    const value = open({ key, iv, tag, encrypted, aad: buildAad(keyId) });
    if (value === undefined) {
      throw credentialUnavailable();
    }
    return value;
  }

  if (parts[0] === CIPHER_VERSION_V1) {
    if (parts.length !== 4) {
      throw credentialUnavailable();
    }
    const iv = Buffer.from(parts[1] as string, 'base64url');
    const tag = Buffer.from(parts[2] as string, 'base64url');
    const encrypted = Buffer.from(parts[3] as string, 'base64url');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || encrypted.length === 0) {
      throw credentialUnavailable();
    }
    for (const key of [ring.primaryKey, ...ring.previousKeys.values()]) {
      const value = open({ key, iv, tag, encrypted, aad: LEGACY_AAD });
      if (value !== undefined) {
        return value;
      }
    }
    throw credentialUnavailable();
  }

  throw credentialUnavailable();
}

/** Returns only the final four characters of a validated API key for display. */
export function getApiKeyLast4(apiKey: string): string {
  return apiKey.slice(-4);
}
