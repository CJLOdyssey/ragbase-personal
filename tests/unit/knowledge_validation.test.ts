import { describe, expect, it } from 'vitest';
import {
  buildLikeContainsPattern,
  parseCreateCollection,
  parseCreateKnowledgeBase,
  parseKnowledgeBaseListQuery,
  parseResourceId,
  parseUpdateCollectionPatch,
  parseUpdateKnowledgeBasePatch,
} from '@/lib/knowledge/validation';

function expectValidationFailed(run: () => unknown): void {
  try {
    run();
    throw new Error('expected VALIDATION_FAILED');
  } catch (error) {
    expect(error).toMatchObject({ code: 'VALIDATION_FAILED', status: 400 });
  }
}

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

describe('knowledge base and collection validation', () => {
  it('normalizes knowledge base creation and rejects invalid or unknown fields', () => {
    expect(
      parseCreateKnowledgeBase({
        name: '  Product Docs  ',
        description: '  技术资料  ',
        embedding_model_id: 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
        settings: { top_k: 5 },
      }),
    ).toEqual({
      name: 'Product Docs',
      description: '技术资料',
      embedding_model_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      settings: { top_k: 5 },
    });
    expectValidationFailed(() =>
      parseCreateKnowledgeBase({ name: 'Only Name', description: '   ' }),
    );
    expectValidationFailed(() => parseCreateKnowledgeBase({ name: 'x'.repeat(80) }));
    expect(
      parseCreateKnowledgeBase({ name: 'x'.repeat(80), embedding_model_id: VALID_UUID }).name,
    ).toHaveLength(80);
    expectValidationFailed(() => parseCreateKnowledgeBase({ name: '   ' }));
    expectValidationFailed(() => parseCreateKnowledgeBase({ name: 'x'.repeat(81) }));
    expectValidationFailed(() =>
      parseCreateKnowledgeBase({ name: 'ok', description: 'x'.repeat(501) }),
    );
    // avatar 已于 0021 下线：schema 为 strict，旧客户端再传该字段会被明确拒绝而不是静默写入。
    expectValidationFailed(() => parseCreateKnowledgeBase({ name: 'ok', avatar: 'docs-icon' }));
    expectValidationFailed(() =>
      parseCreateKnowledgeBase({ name: 'ok', embedding_model_id: 'not-a-uuid' }),
    );
    expectValidationFailed(() =>
      parseCreateKnowledgeBase({ name: 'ok', settings: { value: 'x'.repeat(20_000) } }),
    );
    expectValidationFailed(() => parseCreateKnowledgeBase({ name: 'ok', user_id: VALID_UUID }));
    expectValidationFailed(() => parseCreateKnowledgeBase({ name: 'ok', status: 'deleted' }));
    expectValidationFailed(() => parseCreateKnowledgeBase(null));
    expectValidationFailed(() => parseCreateKnowledgeBase([]));
  });

  it('validates partial knowledge base patches including explicit clearing fields', () => {
    expect(
      parseUpdateKnowledgeBasePatch({
        name: ' Renamed ',
        description: '',
        embedding_model_id: VALID_UUID.toUpperCase(),
        settings: { top_k: 8 },
      }),
    ).toEqual({
      name: 'Renamed',
      description: null,
      embedding_model_id: VALID_UUID,
      settings: { top_k: 8 },
    });
    expect(parseUpdateKnowledgeBasePatch({ description: 'changed' })).toEqual({
      description: 'changed',
    });
    expectValidationFailed(() => parseUpdateKnowledgeBasePatch({ embedding_model_id: null }));
    expectValidationFailed(() => parseUpdateKnowledgeBasePatch({}));
    expectValidationFailed(() => parseUpdateKnowledgeBasePatch({ user_id: VALID_UUID }));
    expectValidationFailed(() => parseUpdateKnowledgeBasePatch({ name: '' }));
    expectValidationFailed(() => parseUpdateKnowledgeBasePatch(null));
  });

  it('validates collection create and partial update payloads', () => {
    expect(parseCreateCollection({ name: ' Docs ', parent_id: VALID_UUID })).toEqual({
      name: 'Docs',
      parent_id: VALID_UUID,
    });
    expect(parseCreateCollection({ name: 'Root' })).toEqual({ name: 'Root', parent_id: null });
    expect(parseCreateCollection({ name: 'x'.repeat(120) }).name).toHaveLength(120);
    expectValidationFailed(() => parseCreateCollection({ name: '   ' }));
    expectValidationFailed(() => parseCreateCollection({ name: 'x'.repeat(121) }));
    expectValidationFailed(() => parseCreateCollection({ name: 'ok', parent_id: 'bad' }));
    expectValidationFailed(() => parseCreateCollection({ name: 'ok', kb_id: VALID_UUID }));

    expect(parseUpdateCollectionPatch({ parent_id: null })).toEqual({ parent_id: null });
    expect(parseUpdateCollectionPatch({ name: ' Renamed ' })).toEqual({ name: 'Renamed' });
    expectValidationFailed(() => parseUpdateCollectionPatch({}));
    expectValidationFailed(() => parseUpdateCollectionPatch({ unknown: true }));
    expectValidationFailed(() => parseUpdateCollectionPatch({ name: '  ' }));
  });

  it('parses pagination and search query boundaries and escapes LIKE wildcards', () => {
    expect(parseKnowledgeBaseListQuery(new URL('http://localhost/api'))).toEqual({
      page: 1,
      page_size: 20,
      q: null,
      sort: 'updated_desc',
    });
    expect(
      parseKnowledgeBaseListQuery(
        new URL('http://localhost/api?page=3&page_size=100&q=%20docs%20&sort=name_asc'),
      ),
    ).toEqual({ page: 3, page_size: 100, q: 'docs', sort: 'name_asc' });
    expect(parseKnowledgeBaseListQuery(new URL('http://localhost/api?q=%20%20'))).toEqual({
      page: 1,
      page_size: 20,
      q: null,
      sort: 'updated_desc',
    });
    expectValidationFailed(() =>
      parseKnowledgeBaseListQuery(new URL('http://localhost/api?sort=unknown')),
    );
    expect(
      parseKnowledgeBaseListQuery(new URL(`http://localhost/api?q=${'a'.repeat(80)}`)).q,
    ).toHaveLength(80);
    expectValidationFailed(() =>
      parseKnowledgeBaseListQuery(new URL('http://localhost/api?page=0')),
    );
    expectValidationFailed(() =>
      parseKnowledgeBaseListQuery(new URL('http://localhost/api?page=abc')),
    );
    expectValidationFailed(() =>
      parseKnowledgeBaseListQuery(new URL('http://localhost/api?page_size=101')),
    );
    expectValidationFailed(() =>
      parseKnowledgeBaseListQuery(new URL(`http://localhost/api?q=${'a'.repeat(81)}`)),
    );
    expect(buildLikeContainsPattern('100%_done!')).toBe('%100!%!_done!!%');
  });

  it('validates and normalizes resource UUID path parameters', () => {
    expect(parseResourceId('AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')).toBe(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    );
    expectValidationFailed(() => parseResourceId('not-a-uuid'));
    expectValidationFailed(() => parseResourceId(undefined));
  });
});
