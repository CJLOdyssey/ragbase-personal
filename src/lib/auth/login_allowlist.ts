import { normalizeEmail } from './crypto';

/** Returns true when the allowlist is empty or contains the normalized email. */
export function isLoginEmailAllowed(email: string, allowlist: readonly string[]): boolean {
  if (allowlist.length === 0) {
    return true;
  }
  return allowlist.includes(normalizeEmail(email));
}
