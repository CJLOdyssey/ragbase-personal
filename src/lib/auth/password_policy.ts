export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

export type PasswordPolicyReason =
  'too_short' | 'too_long' | 'same_as_email' | 'too_common' | 'invalid_characters';

export type PasswordPolicyResult =
  { ok: true } | { ok: false; reason: PasswordPolicyReason; message: string };

const COMMON_PASSWORDS = new Set([
  '123456789012',
  '1234567890123',
  '12345678901234',
  'password1234',
  'password12345',
  'qwertyuiop12',
  'qwertyuiop123',
  '111111111111',
  '000000000000',
  'abcd12345678',
  'a123456789012',
  'iloveyou1234',
  'welcome12345',
  'admin1234567',
  'ragbase12345',
]);

const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;

function violation(reason: PasswordPolicyReason, message: string): PasswordPolicyResult {
  return { ok: false, reason, message };
}

/** Validates the password policy shared by registration and password reset. */
export function validatePasswordPolicy(password: string, email: string): PasswordPolicyResult {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return violation('too_short', `密码至少需要 ${PASSWORD_MIN_LENGTH} 位`);
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return violation('too_long', `密码不能超过 ${PASSWORD_MAX_LENGTH} 位`);
  }
  if (CONTROL_CHARACTER_PATTERN.test(password)) {
    return violation('invalid_characters', '密码不能包含控制字符');
  }
  const normalizedEmail = email.trim().toLowerCase();
  const localPart = normalizedEmail.split('@')[0] ?? '';
  const lowerPassword = password.toLowerCase();
  if (lowerPassword === normalizedEmail || (localPart && lowerPassword === localPart)) {
    return violation('same_as_email', '密码不能与邮箱地址或其前缀相同');
  }
  if (COMMON_PASSWORDS.has(lowerPassword)) {
    return violation('too_common', '该密码过于常见，请更换更安全的密码');
  }
  return { ok: true };
}

export function passwordPolicyErrorDetails(reason: PasswordPolicyReason) {
  return { reason };
}
