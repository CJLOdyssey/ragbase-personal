import { describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import { decryptApiKey, encryptApiKey, getApiKeyLast4 } from '@/lib/model/encryption';
import { TEST_ENCRYPTION_KEY } from '../support/env_fixture';

const API_KEY = 'synthetic_model_api_key_1234567890';
const OTHER_KEY = Buffer.alloc(32, 9).toString('base64');

function expectEncryptionFailure(action: () => unknown): AppError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe('ENCRYPTION_FAILED');
    expect(appError.status).toBe(500);
    expect(appError.message).not.toContain(API_KEY);
    expect(appError.message).not.toContain(TEST_ENCRYPTION_KEY);
    return appError;
  }
  throw new Error('Expected encryption failure');
}

function expectCredentialUnavailable(action: () => unknown): AppError {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    const appError = error as AppError;
    expect(appError.code).toBe('MODEL_CREDENTIAL_UNAVAILABLE');
    expect(appError.status).toBe(503);
    expect(appError.details).toMatchObject({ retryable: false, action: 'reenter_api_key' });
    expect(appError.message).not.toContain(API_KEY);
    expect(appError.message).not.toContain(TEST_ENCRYPTION_KEY);
    return appError;
  }
  throw new Error('Expected credential-unavailable failure');
}

describe('model API key encryption', () => {
  it('round-trips with AES-256-GCM using a fresh IV and never embeds plaintext', () => {
    const first = encryptApiKey(API_KEY, TEST_ENCRYPTION_KEY);
    const second = encryptApiKey(API_KEY, TEST_ENCRYPTION_KEY);

    // v2 envelopes carry the wrapping key id so rotation stays decryptable.
    expect(first).toMatch(
      /^v2\.[a-z0-9][a-z0-9_-]{0,15}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
    );
    expect(first).not.toContain(API_KEY);
    expect(second).not.toContain(API_KEY);
    expect(first).not.toBe(second);
    expect(decryptApiKey(first, TEST_ENCRYPTION_KEY)).toBe(API_KEY);
    expect(decryptApiKey(second, TEST_ENCRYPTION_KEY)).toBe(API_KEY);
    expect(getApiKeyLast4(API_KEY)).toBe('7890');
  });

  it('rejects wrong master keys, tampered envelopes and malformed keys safely', () => {
    const encrypted = encryptApiKey(API_KEY, TEST_ENCRYPTION_KEY);

    expectCredentialUnavailable(() => decryptApiKey(encrypted, OTHER_KEY));

    const parts = encrypted.split('.');
    const tamperedTag = `${parts[0]}.${parts[1]}.${parts[2]}.${parts[3]?.startsWith('A') ? 'B' : 'A'}${parts[3]?.slice(1)}.${parts[4]}`;
    expectCredentialUnavailable(() => decryptApiKey(tamperedTag, TEST_ENCRYPTION_KEY));

    const tamperedCiphertext = `${parts[0]}.${parts[1]}.${parts[2]}.${parts[3]}.${parts[4]?.startsWith('A') ? 'B' : 'A'}${parts[4]?.slice(1)}`;
    expectCredentialUnavailable(() => decryptApiKey(tamperedCiphertext, TEST_ENCRYPTION_KEY));

    expectCredentialUnavailable(() => decryptApiKey('v2.a.b.c', TEST_ENCRYPTION_KEY));
    expectCredentialUnavailable(() => decryptApiKey('not-an-envelope', TEST_ENCRYPTION_KEY));
    // A structurally invalid master key is a deployment fault, not a stored-credential fault.
    expectEncryptionFailure(() => decryptApiKey(encrypted, 'not-base64'));
    expectEncryptionFailure(() => decryptApiKey(encrypted, Buffer.alloc(16, 1).toString('base64')));
    expectEncryptionFailure(() => encryptApiKey(API_KEY, 'not-base64'));
  });
});
