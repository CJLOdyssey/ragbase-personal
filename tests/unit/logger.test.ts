import { describe, expect, it } from 'vitest';
import type { DestinationStream } from 'pino';
import { createLogger } from '@/lib/logger';

describe('structured logger', () => {
  it('emits JSON with stable metadata and redacts private fields', () => {
    const lines: string[] = [];
    const destination: DestinationStream = {
      write(message: string) {
        lines.push(message);
      },
    };
    const logger = createLogger({ env: 'test', level: 'info', destination });

    logger.info({
      event: 'auth.login',
      msg: 'login succeeded',
      request_id: 'req_logger_12345',
      api_key: 'synthetic-api-key',
      nested: {
        password: 'synthetic-password',
        email: 'person@example.test',
        answer: 'private answer',
      },
      headers: {
        authorization: 'Bearer synthetic-token',
        cookie: 'session=synthetic-cookie',
      },
      question: 'private question',
    });

    expect(lines).toHaveLength(1);
    const record = JSON.parse(lines[0] as string) as Record<string, unknown>;
    expect(record.service).toBe('web');
    expect(record.env).toBe('test');
    expect(record.level).toBe('info');
    expect(record.event).toBe('auth.login');
    expect(record.request_id).toBe('req_logger_12345');
    expect(record.api_key).toBe('[REDACTED]');
    expect(record.question).toBe('[REDACTED]');
    expect(record.nested).toEqual({
      password: '[REDACTED]',
      email: '[REDACTED]',
      answer: '[REDACTED]',
    });
    expect(record.headers).toEqual({
      authorization: '[REDACTED]',
      cookie: '[REDACTED]',
    });
    expect(Number.isNaN(Date.parse(String(record.time)))).toBe(false);
    expect(lines[0]).not.toContain('synthetic-api-key');
    expect(lines[0]).not.toContain('synthetic-password');
    expect(lines[0]).not.toContain('synthetic-token');
    expect(lines[0]).not.toContain('private question');
  });
});
