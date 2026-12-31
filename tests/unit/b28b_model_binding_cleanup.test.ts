import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseCreateKnowledgeBase,
  parseUpdateKnowledgeBasePatch,
} from '@/lib/knowledge/validation';
import {
  buildKnowledgeBaseModelPatch,
  resolveKbEmbeddingModelItem,
  resolveModelNames,
} from '@/lib/ui/kb_detail';
import { kbEmbeddingModelError } from '@/lib/ui/kb_list';
import { buildKbModelOptions, isKbModelUsable } from '@/lib/ui/kb_models';

const ROOT = process.cwd();
const read = (relativePath: string) => readFileSync(join(ROOT, relativePath), 'utf8');

const EMBEDDING_UUID = '11111111-1111-4111-8111-111111111111';
const OTHER_UUID = '22222222-2222-4222-8222-222222222222';

describe('B28B / T120 model-bindings removal and deterministic auto selection', () => {
  it('removes the bindings route, schema table and legacy binding service/validation symbols', () => {
    expect(existsSync(join(ROOT, 'src/app/api/v1/model-bindings/route.ts'))).toBe(false);
    const schema = read('src/lib/db/schema/models.ts');
    const modelService = read('src/lib/model/service.ts');
    const modelValidation = read('src/lib/model/validation.ts');
    const deletion = read('src/lib/account/deletion.ts');
    const backup = read('src/lib/backup/processor.ts');
    const initialization = read('src/lib/model/initialization.ts');
    for (const source of [
      schema,
      modelService,
      modelValidation,
      deletion,
      backup,
      initialization,
    ]) {
      expect(source).not.toMatch(/modelBindings|model_bindings|model-bindings/);
    }
    expect(modelValidation).not.toContain('parseModelBindings');
    expect(modelValidation).not.toContain('ModelBindingKey');
    expect(modelService).not.toContain('resolveBoundModel');
    expect(backup).toContain('user_settings');
    expect(backup).not.toContain('reindexRequested');
  });

  it('auto-select helper is deterministic and returns a 503 with model-service guidance', () => {
    const autoSelect = read('src/lib/model/auto_select.ts');
    expect(autoSelect).toContain('eq(models.enabled, true)');
    expect(autoSelect).toContain("eq(modelServices.status, 'active')");
    expect(autoSelect).toContain('isNull(models.deletedAt)');
    expect(autoSelect).toContain('isNull(modelServices.deletedAt)');
    expect(autoSelect).toMatch(
      /\.orderBy\(\s*asc\(modelServices\.createdAt\),\s*asc\(modelServices\.id\),\s*asc\(models\.createdAt\),\s*asc\(models\.id\),?\s*\)/,
    );
    expect(autoSelect).toContain('.limit(1)');
    expect(autoSelect).toContain('buildModelNotConfiguredError(modelType)');
    const service = read('src/lib/model/service.ts');
    expect(service).toContain("code: 'MODEL_NOT_CONFIGURED'");
    expect(service).toContain('status: 503');
    expect(service).toContain("guide_path: '/ai-services'");
  });

  it('chat selection uses request > session > auto and never falls back to fallback_chat', () => {
    const chatService = read('src/lib/chat/service.ts');
    expect(chatService).not.toMatch(/fallback_chat|fallbackBinding|备用模型/);
    expect(chatService).toContain(
      "const modelSource = requestedModelId ? 'request' : sessionModelId ? 'session' : 'auto'",
    );
    expect(chatService).toContain('resolveRequestedChatModel');
    expect(chatService).toContain('ModelGateway.resolveChatModel(input.userId)');
    expect(chatService).toContain('providerFallback: false');
    const gateway = read('src/lib/model/gateway.ts');
    expect(gateway).toContain('resolveChatModel');
    expect(gateway).toContain("resolveAutoSelectedModel(userId, 'embedding')");
    expect(gateway).not.toContain('binding_key');
    const schema = read('src/lib/db/schema/chat.ts');
    expect(schema).toContain("'auto'");
    expect(schema).not.toContain('fallback_chat');
  });

  it('0026 migration backs up before dropping and preserves existing KB embedding values', () => {
    const sql = read('src/lib/db/migrations/0026_remove_model_bindings_and_auto_model.sql');
    const backfillIndex = sql.indexOf('UPDATE "knowledge_bases"');
    const dropIndex = sql.indexOf('DROP TABLE IF EXISTS "model_bindings"');
    expect(backfillIndex).toBeGreaterThan(-1);
    expect(dropIndex).toBeGreaterThan(backfillIndex);
    expect(sql).toContain('mb."binding_key" = \'embedding\'');
    expect(sql).toContain('kb."embedding_model_id" IS NULL');
    expect(sql).toContain('m."model_type" = \'embedding\'');
    expect(sql).toContain("WHERE \"model_source\" IN ('binding', 'fallback')");
    expect(sql).toContain(
      "CHECK (\"model_source\" IS NULL OR \"model_source\" IN ('request', 'session', 'auto'))",
    );
    const backupDoc = read('docs/data/model_bindings_drop_backup.md');
    expect(backupDoc).toContain('model_bindings_backup_0026');
    expect(backupDoc).toContain('knowledge_bases_embedding_backup_0026');
    expect(backupDoc).toContain('## 回滚');
  });
});

describe('B28B / T121 knowledge-base model configuration', () => {
  it('requires an enabled embedding model on create/update and rejects clearing it', () => {
    expect(() => parseCreateKnowledgeBase({ name: '无索引库' })).toThrow();
    expect(
      parseCreateKnowledgeBase({ name: '索引库', embedding_model_id: EMBEDDING_UUID })
        .embedding_model_id,
    ).toBe(EMBEDDING_UUID);
    expect(() => parseUpdateKnowledgeBasePatch({ embedding_model_id: null })).toThrow();
    expect(parseUpdateKnowledgeBasePatch({ embedding_model_id: OTHER_UUID })).toMatchObject({
      embedding_model_id: OTHER_UUID,
    });
  });

  it('UI prompt prevents save without an embedding model and filters unusable models', () => {
    expect(kbEmbeddingModelError('', false)).toBe(
      '暂无可用的嵌入模型，请先前往「模型服务」配置索引模型',
    );
    expect(kbEmbeddingModelError('', true)).toBe('请选择索引模型');
    expect(kbEmbeddingModelError(EMBEDDING_UUID, true)).toBeNull();
    expect(isKbModelUsable({ id: 'm1', name: 'bge', enabled: false }, [])).toBe(false);
    expect(
      isKbModelUsable({ id: 'm1', name: 'bge', service_id: 's1', enabled: true }, [
        { id: 's1', status: 'disabled' },
      ]),
    ).toBe(false);
    const options = buildKbModelOptions(
      [
        { id: 'm1', name: 'bge', model_type: 'embedding', service_id: 's1', enabled: true },
        { id: 'm2', name: 'off', model_type: 'embedding', service_id: 's1', enabled: false },
      ],
      [{ id: 's1', status: 'active' }],
    );
    expect(options.map((item) => item.id)).toEqual(['m1']);
  });

  it('detail helpers read KB embedding only, label empty text model as auto and strip global fallback', () => {
    const kb = {
      id: 'kb1',
      name: '知识库',
      description: '',
      embedding_model_id: null,
      status: 'active' as const,
      deleted_at: null,
      document_count: 0,
      chunk_count: 0,
      settings: {},
      created_at: '2026-12-31T00:00:00.000Z',
      updated_at: '2026-12-31T00:00:00.000Z',
    };
    const models = [
      {
        id: EMBEDDING_UUID,
        service_id: 's1',
        name: 'bge-m3',
        model_type: 'embedding' as const,
        enabled: true,
        capabilities: {},
        created_at: '2026-12-31T00:00:00.000Z',
        updated_at: '2026-12-31T00:00:00.000Z',
      },
    ];
    expect(resolveModelNames(kb, models)).toEqual({ embedding: '', text: '自动选择', image: '' });
    expect(resolveKbEmbeddingModelItem(kb, models)).toBeNull();
    expect(
      resolveKbEmbeddingModelItem({ ...kb, embedding_model_id: EMBEDDING_UUID }, models)?.name,
    ).toBe('bge-m3');
    expect(() => buildKnowledgeBaseModelPatch('embedding', '', {})).toThrow('请选择索引模型');
    expect(buildKnowledgeBaseModelPatch('embedding', EMBEDDING_UUID, {})).toEqual({
      embedding_model_id: EMBEDDING_UUID,
    });
    expect(
      buildKnowledgeBaseModelPatch('text', '', { dataset_text_model_id: EMBEDDING_UUID, x: 1 }),
    ).toEqual({ settings: { x: 1 } });
    const detailSource = read(
      'src/app/(app)/knowledge-bases/[id]/knowledge_base_detail_client.tsx',
    );
    expect(detailSource).not.toContain('/api/v1/model-bindings');
    expect(detailSource).not.toContain('全局默认');
    expect(detailSource).not.toContain('跟随默认');
    const listSource = read('src/app/(app)/knowledge-bases/knowledge_bases_client.tsx');
    expect(listSource).toContain('索引模型未配置，请编辑知识库选择已启用的索引模型');
    expect(listSource).toContain('embedding_model_id: formModal.indexModelId');
    const importSource = read(
      'src/app/(app)/knowledge-bases/[id]/import/knowledge_base_import_client.tsx',
    );
    expect(importSource).toContain('embedding_model_id');
    expect(importSource).toContain('/ai-services');
  });

  it('KB model resolution resolves embedding strictly from KB and auto-selects text understanding model', () => {
    const kbModels = read('src/lib/model/kb_models.ts');
    expect(kbModels).toContain('kbEmbeddingMissingError');
    expect(kbModels).toContain("reason: 'kb_embedding_model_missing'");
    expect(kbModels).toContain("guide_path: '/ai-services'");
    expect(kbModels).toContain("resolveAutoSelectedModel(userId, 'chat')");
    expect(kbModels).not.toContain('resolveBoundModel');
    const retrieval = read('src/lib/retrieval/service.ts');
    expect(retrieval).not.toMatch(/resolveBoundModel|ModelGateway\.embedTexts\(/);
    expect(retrieval).toContain('missing:');
    expect(retrieval).toContain('ModelGateway.embedTextsWithModel');
    const importProcessor = read('src/lib/ingestion/import_processor.ts');
    expect(importProcessor).toContain('resolveKbEmbeddingModel(job.userId, {');
  });
});
