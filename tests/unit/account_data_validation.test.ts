import { describe, expect, it } from 'vitest';
import {
  parseFeedbackListQuery,
  parseSubmitFeedbackBody,
  parseUpdateFeedbackNoteBody,
} from '@/lib/chat/feedback_validation';
import { AppError } from '@/lib/errors/app_error';
import { parseUpdateGeneralSettingsBody } from '@/lib/settings/general';
import { parseUsageWindow } from '@/lib/usage/summary';

function captureAppError(fn: () => unknown): AppError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(AppError);
    return error as AppError;
  }
  throw new Error('Expected function to throw AppError');
}

describe('general settings validation', () => {
  it('accepts a valid partial update and trims no unrelated fields', () => {
    expect(
      parseUpdateGeneralSettingsBody({
        theme: 'dark',
        font_size: 12,
        send_mode: 'ctrl_enter',
        accent: 'indigo',
        reduce_motion: true,
      }),
    ).toEqual({
      theme: 'dark',
      font_size: 12,
      send_mode: 'ctrl_enter',
      accent: 'indigo',
      reduce_motion: true,
    });
    expect(parseUpdateGeneralSettingsBody({ font_size: 20 })).toEqual({ font_size: 20 });
    expect(
      parseUpdateGeneralSettingsBody({
        theme: 'system',
        language: 'en-US',
        timezone: 'Asia/Tokyo',
      }),
    ).toEqual({ theme: 'system', language: 'en-US', timezone: 'Asia/Tokyo' });
  });

  it('rejects empty, unknown, out-of-range and mixed invalid updates', () => {
    expect(captureAppError(() => parseUpdateGeneralSettingsBody({})).code).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      captureAppError(() => parseUpdateGeneralSettingsBody({ theme: 'dark', font_size: 21 })).code,
    ).toBe('VALIDATION_FAILED');
    expect(
      captureAppError(() =>
        parseUpdateGeneralSettingsBody({ theme: 'dark', reduce_motion: false, unknown: 1 }),
      ).code,
    ).toBe('VALIDATION_FAILED');
    expect(captureAppError(() => parseUpdateGeneralSettingsBody({ accent: 'orange' })).code).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      captureAppError(() => parseUpdateGeneralSettingsBody({ theme: 'dark', extra: 1 })).code,
    ).toBe('VALIDATION_FAILED');
    expect(captureAppError(() => parseUpdateGeneralSettingsBody({ language: 'fr-FR' })).code).toBe(
      'VALIDATION_FAILED',
    );
    expect(
      captureAppError(() => parseUpdateGeneralSettingsBody({ timezone: 'Mars/Olympus' })).code,
    ).toBe('VALIDATION_FAILED');
  });
});

describe('feedback validation', () => {
  it('requires rating and trims or clears notes without accepting status overrides', () => {
    expect(parseSubmitFeedbackBody({ rating: 'up' })).toEqual({ rating: 'up', note: null });
    expect(parseSubmitFeedbackBody({ rating: 'down', note: '  需要更准确  ' })).toEqual({
      rating: 'down',
      note: '需要更准确',
    });
    expect(parseSubmitFeedbackBody({ rating: 'up', note: '   ' })).toEqual({
      rating: 'up',
      note: null,
    });
    expect(
      captureAppError(() => parseSubmitFeedbackBody({ rating: 'up', status: 'resolved' })).code,
    ).toBe('VALIDATION_FAILED');
    expect(captureAppError(() => parseSubmitFeedbackBody({ rating: 'neutral' })).code).toBe(
      'VALIDATION_FAILED',
    );
  });

  it('allows only a note field in feedback updates and clears blank notes', () => {
    expect(parseUpdateFeedbackNoteBody({ note: '已复核' })).toEqual({ note: '已复核' });
    expect(parseUpdateFeedbackNoteBody({ note: '   ' })).toEqual({ note: null });
    expect(
      captureAppError(() => parseUpdateFeedbackNoteBody({ note: 'x', rating: 'up' })).code,
    ).toBe('VALIDATION_FAILED');
    expect(captureAppError(() => parseUpdateFeedbackNoteBody({})).code).toBe('VALIDATION_FAILED');
    expect(
      captureAppError(() => parseUpdateFeedbackNoteBody({ note: 'x'.repeat(1001) })).code,
    ).toBe('VALIDATION_FAILED');
  });

  it('parses pagination defaults and boundaries', () => {
    expect(parseFeedbackListQuery(new URL('http://localhost/api/v1/feedbacks'))).toEqual({
      page: 1,
      page_size: 20,
    });
    expect(
      parseFeedbackListQuery(new URL('http://localhost/api/v1/feedbacks?page=3&page_size=100')),
    ).toEqual({ page: 3, page_size: 100 });
    expect(
      captureAppError(() =>
        parseFeedbackListQuery(new URL('http://localhost/api/v1/feedbacks?page_size=101')),
      ).code,
    ).toBe('VALIDATION_FAILED');
  });
});

describe('usage window parsing', () => {
  it('defaults to 7d and accepts only 24h, 7d and 30d', () => {
    expect(parseUsageWindow(new URLSearchParams())).toBe('7d');
    expect(parseUsageWindow(new URLSearchParams('window=24h'))).toBe('24h');
    expect(parseUsageWindow(new URLSearchParams('window=7d'))).toBe('7d');
    expect(parseUsageWindow(new URLSearchParams('window=30d'))).toBe('30d');
    expect(captureAppError(() => parseUsageWindow(new URLSearchParams('window=all'))).code).toBe(
      'VALIDATION_FAILED',
    );
  });
});
