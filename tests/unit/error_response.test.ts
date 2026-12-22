import { describe, expect, it } from 'vitest';
import { AppError, toErrorResponse } from '@/lib/errors/app_error';

describe('error response mapping', () => {
  it('preserves public fields for typed application errors', () => {
    const error = new AppError({
      code: 'VALIDATION_FAILED',
      message: '请求参数不合法',
      status: 400,
      details: { field: 'email' },
      cause: new Error('internal detail that must stay private'),
    });

    const mapped = toErrorResponse(error, 'req_error_12345');

    expect(mapped).toEqual({
      status: 400,
      body: {
        error: {
          code: 'VALIDATION_FAILED',
          message: '请求参数不合法',
          details: { field: 'email' },
          request_id: 'req_error_12345',
        },
      },
    });
    expect(JSON.stringify(mapped)).not.toContain('internal detail');
  });

  it('hides unexpected exception details', () => {
    const mapped = toErrorResponse(new Error('database password leaked'), 'req_error_67890');

    expect(mapped.status).toBe(500);
    expect(mapped.body.error.code).toBe('INTERNAL_ERROR');
    expect(mapped.body.error.request_id).toBe('req_error_67890');
    expect(JSON.stringify(mapped)).not.toContain('database password leaked');
  });
});
