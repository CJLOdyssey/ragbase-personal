import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

/** 选模链：本次请求 > 会话偏好 > 确定性自动选模，不再使用账户绑定。 */
describe('模型选择链', () => {
  it('service 按 request/session/auto 顺序推导并记录来源', async () => {
    const source = await readFile('src/lib/chat/service.ts', 'utf8');
    expect(source).toContain('const requestedModelId = input.model_id ?? null');
    expect(source).toContain(
      'const sessionModelId = (activeSession as { modelId?: string | null }).modelId ?? null',
    );
    expect(source).toContain('const resolvedModelId = requestedModelId ?? sessionModelId');
    expect(source).toContain(
      "const modelSource = requestedModelId ? 'request' : sessionModelId ? 'session' : 'auto';",
    );
    expect(source).not.toContain('fallback_chat');
    expect(source).toContain('modelSource: input.modelSource ?? null');
  });

  it('会话级偏好可独立设置且不动账户绑定', async () => {
    const source = await readFile('src/lib/chat/service.ts', 'utf8');
    expect(source).toContain('export async function updateChatSessionModel');
    const route = await readFile('src/app/api/v1/chat/sessions/[id]/route.ts', 'utf8');
    expect(route).toContain('updateChatSessionModel');
    expect(route).not.toContain('/api/v1/model-bindings');
    expect(source).toContain('ModelGateway.resolveChatModel');
  });

  it('迁移覆盖两列与来源枚举约束', async () => {
    const sql = await readFile(
      'src/lib/db/migrations/0019_session_model_and_run_source.sql',
      'utf8',
    );
    expect(sql).toContain('ALTER TABLE "chat_sessions" ADD COLUMN IF NOT EXISTS "model_id"');
    expect(sql).toContain('chat_runs_model_source_check');
    expect(sql).toContain("'request', 'session', 'binding', 'fallback'");
  });

  it('上下文预算进入企业 2.0 量级', async () => {
    const prompts = await readFile('src/lib/chat/prompts.ts', 'utf8');
    expect(prompts).toContain('HISTORY_TOKEN_BUDGET = 12000');
    expect(prompts).toContain('MATERIAL_TOKEN_BUDGET = 12000');
    expect(prompts).toContain('OUTPUT_TOKEN_BUDGET = 4000');
  });

  it('CI 产出可部署产物', async () => {
    const ci = await readFile('.github/workflows/ci.yml', 'utf8');
    expect(ci).toContain('name: next-build');
    expect(ci).toContain('tar -czf next-build.tgz .next src package.json next.config.ts');
  });
});
