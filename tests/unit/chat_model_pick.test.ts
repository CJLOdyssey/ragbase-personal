import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

/**
 * 输入区选模型必须只作用于本次提问。
 * 早前实现把选择器接到 PUT /model-bindings，而该接口是整体覆盖，
 * 一旦漏传 embedding 就会把账户的向量模型清空，导致全库检索降级。
 */
describe('输入区模型选择不得写账户绑定', () => {
  it('两个入口的选择器都不再调用 model-bindings', async () => {
    for (const file of [
      'src/app/(app)/home_client.tsx',
      'src/app/(app)/chat/[id]/chat_client.tsx',
    ]) {
      const source = await readFile(file, 'utf8');
      const pickBody = source.slice(source.indexOf('const pickModel'));
      const segment = pickBody.slice(0, pickBody.indexOf('};'));
      expect(segment).not.toContain('/api/v1/model-bindings');
      expect(segment).toContain('PICKED_MODEL_STORAGE_KEY');
    }
  });

  it('发问请求携带所选模型', async () => {
    const source = await readFile('src/app/(app)/chat/[id]/chat_client.tsx', 'utf8');
    expect(source).toContain('model_id: activeModelId');
  });

  it('后端按请求模型严格解析，且不接受非对话模型', async () => {
    const source = await readFile('src/lib/chat/service.ts', 'utf8');
    expect(source).toContain('run.modelId');
    expect(source).toContain("eq(models.modelType, 'chat')");
    const validation = await readFile('src/lib/chat/validation.ts', 'utf8');
    expect(validation).toContain('model_id: uuidSchema.optional()');
  });
});
