import { describe, expect, it } from 'vitest';
import { resolveRequestId } from '@/lib/http/request_id';

describe('request id resolution', () => {
  it('reuses a safe client request id', () => {
    expect(resolveRequestId('req_client_12345')).toBe('req_client_12345');
  });

  it.each([
    ['missing', null],
    ['empty', ''],
    ['too short', 'short'],
    ['contains spaces', 'req invalid id'],
    ['contains path characters', '../etc/passwd'],
    ['too long', 'a'.repeat(129)],
  ])('generates a new id when the candidate is %s', (_name, candidate) => {
    const first = resolveRequestId(candidate);
    const second = resolveRequestId(candidate);

    expect(first).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(second).toMatch(/^req_[0-9a-f-]{36}$/);
    expect(first).not.toBe(second);
  });
});
