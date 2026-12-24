import { describe, expect, it } from 'vitest';
import { isLoginEmailAllowed } from '@/lib/auth/login_allowlist';

describe('login email allowlist', () => {
  it('allows every email when no allowlist is configured', () => {
    expect(isLoginEmailAllowed('anyone@example.test', [])).toBe(true);
  });

  it('allows only normalized allowlisted emails', () => {
    const allowlist = ['owner@example.test', 'admin@example.test'];
    expect(isLoginEmailAllowed(' Owner@Example.TEST ', allowlist)).toBe(true);
    expect(isLoginEmailAllowed('ADMIN@example.test', allowlist)).toBe(true);
    expect(isLoginEmailAllowed('other@example.test', allowlist)).toBe(false);
  });
});
