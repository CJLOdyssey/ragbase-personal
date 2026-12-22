import { describe, expect, it } from 'vitest';
import { AppError } from '@/lib/errors/app_error';
import { parseTrashSelection } from '@/lib/trash/validation';

const VALID_ID = '11111111-1111-4111-8111-111111111111';

describe('trash request validation', () => {
  it('accepts each top-level resource type and normalizes UUID case', () => {
    for (const resourceType of ['knowledge_base', 'document', 'chat_session', 'memory'] as const) {
      expect(
        parseTrashSelection({
          resource_type: resourceType,
          id: VALID_ID.toUpperCase(),
        }),
      ).toEqual({ resource_type: resourceType, id: VALID_ID });
    }
  });

  it('rejects unknown resource types, non-UUID ids and unknown fields', () => {
    const invalidBodies: unknown[] = [
      { resource_type: 'chunk', id: VALID_ID },
      { resource_type: 'knowledge_base', id: 'not-a-uuid' },
      { resource_type: 'knowledge_base', id: VALID_ID, extra: true },
      { resource_type: 'document' },
    ];
    for (const raw of invalidBodies) {
      expect(() => parseTrashSelection(raw)).toThrowError(AppError);
      try {
        parseTrashSelection(raw);
      } catch (error) {
        expect(error).toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
      }
    }
  });

  it('rejects non-object bodies and missing values', () => {
    for (const raw of [null, 'knowledge_base', [], {}]) {
      expect(() => parseTrashSelection(raw)).toThrowError(AppError);
    }
  });
});
