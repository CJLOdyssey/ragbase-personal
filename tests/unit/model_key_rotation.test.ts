import { createCipheriv, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptApiKey,
  encryptApiKey,
  getApiKeyLast4,
  readEnvelopeKeyId,
  resolveMasterKeyRing,
  type MasterKeyRing,
} from '@/lib/model/encryption';
import { parsePreviousKeyRing } from '@/lib/config/schema';
import { AppError } from '@/lib/errors/app_error';

const key = (): Buffer => randomBytes(32);

function ring(overrides: Partial<MasterKeyRing> = {}): MasterKeyRing {
  return {
    primaryKeyId: 'k2',
    primaryKey: key(),
    previousKeys: new Map<string, Buffer>(),
    ...overrides,
  };
}

/** Builds a pre-versioning envelope the way the retired implementation wrote it. */
function legacyV1Envelope(plaintext: string, masterKey: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', masterKey, iv);
  cipher.setAAD(Buffer.from('ragbase:model_api_key:v1', 'utf8'));
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

describe('model api key envelope encryption', () => {
  it('round-trips through the primary key and records the key id', () => {
    const active = ring();
    const envelope = encryptApiKey('placeholder-key-0001', active);

    expect(envelope.startsWith('v2.k2.')).toBe(true);
    expect(envelope.split('.')).toHaveLength(5);
    expect(readEnvelopeKeyId(envelope)).toBe('k2');
    expect(decryptApiKey(envelope, active)).toBe('placeholder-key-0001');
  });

  it('keeps legacy v1 envelopes readable when the retired key is in the ring', () => {
    const retired = key();
    const active = ring({ previousKeys: new Map([['k1', retired]]) });
    const envelope = legacyV1Envelope('sk-legacy-0002', retired);

    expect(readEnvelopeKeyId(envelope)).toBeNull();
    expect(decryptApiKey(envelope, active)).toBe('sk-legacy-0002');
  });

  it('fails with an operator-actionable, secret-free error for an unknown key id', () => {
    const active = ring();
    const foreign = ring({ primaryKeyId: 'k9', primaryKey: key() });
    const envelope = encryptApiKey('sk-foreign-0003', foreign);

    let thrown: unknown;
    try {
      decryptApiKey(envelope, active);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(AppError);
    const error = thrown as AppError;
    expect(error.code).toBe('MODEL_CREDENTIAL_UNAVAILABLE');
    expect(error.status).toBe(503);
    expect(error.details).toMatchObject({ retryable: false, action: 'reenter_api_key' });
    // Public copy must stay user-facing: no key material or config names.
    expect(error.message).not.toMatch(/k9|base64|APP_ENCRYPTION|密钥加解密失败/);
    expect(error.message).toContain('重新填写 API Key');
  });

  it('rejects tampered ciphertext and truncated envelopes', () => {
    const active = ring();
    const envelope = encryptApiKey('sk-tampered-0004', active);
    const parts = envelope.split('.');
    const flipped = Buffer.from(parts[4] as string, 'base64url');
    flipped[0] = flipped[0]! ^ 0xff;
    const tampered = [parts[0], parts[1], parts[2], parts[3], flipped.toString('base64url')].join(
      '.',
    );

    expect(() => decryptApiKey(tampered, active)).toThrow(AppError);
    expect(() => decryptApiKey('v2.k2.only-three.and-four', active)).toThrow(AppError);
    expect(() => decryptApiKey('not-an-envelope', active)).toThrow(AppError);
  });

  it('only ever exposes the last four characters for display', () => {
    expect(getApiKeyLast4('sk-abcdefgh1234')).toBe('1234');
  });

  it('parses the previous key ring and drops malformed entries', () => {
    const first = randomBytes(32).toString('base64');
    const second = randomBytes(32).toString('base64');
    const parsed = parsePreviousKeyRing(` k1:${first} , k2:${second} , broken`);

    expect([...parsed.keys()]).toEqual(['k1', 'k2']);
    expect(parsed.get('k1')).toBe(first);
    expect(parsePreviousKeyRing(undefined).size).toBe(0);
    expect(parsePreviousKeyRing('k1:not-base64').size).toBe(0);
  });
});
