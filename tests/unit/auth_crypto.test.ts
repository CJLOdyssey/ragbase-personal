import { describe, expect, it } from 'vitest';
import {
  constantTimeEqualHex,
  defaultDisplayName,
  generateSixDigitCode,
  hmacSha256Hex,
  maskEmail,
  normalizeEmail,
  sha256Hex,
} from '@/lib/auth/crypto';

describe('auth crypto helpers', () => {
  it('normalizes and masks email addresses without leaking the local part', () => {
    expect(normalizeEmail('  User.Name@Example.TEST ')).toBe('user.name@example.test');
    expect(maskEmail('User.Name@Example.TEST')).toBe('u***@example.test');
    expect(maskEmail('not-an-email')).toBe('***');
  });

  it('derives a bounded default display name from the email local part', () => {
    expect(defaultDisplayName('alice@example.test')).toBe('alice');
    expect(defaultDisplayName('   ')).toBe('用户');
    expect(defaultDisplayName(`${'a'.repeat(120)}@example.test`).length).toBe(80);
  });

  it('produces stable SHA-256 and keyed HMAC digests', () => {
    expect(sha256Hex('same')).toBe(sha256Hex('same'));
    expect(sha256Hex('same')).toHaveLength(64);
    expect(sha256Hex('same')).not.toBe(sha256Hex('different'));

    expect(hmacSha256Hex('code', 'secret')).toBe(hmacSha256Hex('code', 'secret'));
    expect(hmacSha256Hex('code', 'secret')).not.toBe(hmacSha256Hex('code', 'other-secret'));
  });

  it('compares hexadecimal digests in constant time and rejects malformed input', () => {
    const digest = sha256Hex('value');
    expect(constantTimeEqualHex(digest, digest.toUpperCase())).toBe(true);
    expect(constantTimeEqualHex(digest, sha256Hex('other'))).toBe(false);
    expect(constantTimeEqualHex(digest, 'zz')).toBe(false);
    expect(constantTimeEqualHex('', '')).toBe(false);
  });

  it('generates six-digit numeric codes including leading zeros', () => {
    for (let index = 0; index < 100; index += 1) {
      expect(generateSixDigitCode()).toMatch(/^\d{6}$/);
    }
  });
});
