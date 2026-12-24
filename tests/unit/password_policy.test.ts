import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  passwordPolicyErrorDetails,
  validatePasswordPolicy,
} from '@/lib/auth/password_policy';

const STRONG = 'correct-horse-battery-42';

describe('password policy', () => {
  it('accepts a strong password within the 12-128 length boundary', () => {
    expect(validatePasswordPolicy(STRONG, 'user@example.test')).toEqual({ ok: true });
    expect(validatePasswordPolicy('a'.repeat(PASSWORD_MIN_LENGTH), 'user@example.test').ok).toBe(
      true,
    );
    expect(validatePasswordPolicy('a'.repeat(PASSWORD_MAX_LENGTH), 'user@example.test').ok).toBe(
      true,
    );
  });

  it('rejects short, long, email-derived, common and control-character passwords', () => {
    expect(validatePasswordPolicy('short-pass', 'user@example.test')).toMatchObject({
      ok: false,
      reason: 'too_short',
    });
    expect(
      validatePasswordPolicy('a'.repeat(PASSWORD_MAX_LENGTH + 1), 'user@example.test'),
    ).toMatchObject({
      ok: false,
      reason: 'too_long',
    });
    expect(validatePasswordPolicy('user@example.test', 'user@example.test')).toMatchObject({
      ok: false,
      reason: 'same_as_email',
    });
    expect(
      validatePasswordPolicy('Username-Long-Password', 'username-long-password@example.test'),
    ).toMatchObject({
      ok: false,
      reason: 'same_as_email',
    });
    expect(validatePasswordPolicy('Password1234', 'user@example.test')).toMatchObject({
      ok: false,
      reason: 'too_common',
    });
    expect(validatePasswordPolicy('strong-pass\nword-123', 'user@example.test')).toMatchObject({
      ok: false,
      reason: 'invalid_characters',
    });
    expect(passwordPolicyErrorDetails('too_short')).toEqual({ reason: 'too_short' });
  });
});
