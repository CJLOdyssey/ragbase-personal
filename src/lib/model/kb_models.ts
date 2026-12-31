import 'server-only';
import { AppError } from '@/lib/errors/app_error';
import { resolveAutoSelectedModel } from './auto_select';
import { resolveModelById, type ResolvedModelConfig } from './service';
import { SETTINGS_IMAGE_MODEL_KEY, SETTINGS_TEXT_MODEL_KEY } from '@/lib/knowledge/settings_keys';

export interface KbModelRef {
  id?: string;
  embeddingModelId: string | null;
  settingsJson: unknown;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function modelIdFromSettings(settings: unknown, key: string): string | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null;
  const raw = (settings as Record<string, unknown>)[key];
  return typeof raw === 'string' && UUID_PATTERN.test(raw) ? raw.toLowerCase() : null;
}

export function kbEmbeddingMissingError(kb: KbModelRef): AppError {
  return new AppError({
    code: 'MODEL_NOT_CONFIGURED',
    message:
      '当前知识库尚未配置索引模型，请前往知识库设置选择已启用的嵌入模型；若尚无可用嵌入模型，请先前往「模型服务」添加并启用嵌入模型',
    status: 503,
    details: {
      reason: 'kb_embedding_model_missing',
      kb_id: kb.id ?? null,
      guide_path: '/ai-services',
    },
  });
}

export function assertKbEmbeddingConfigured(kb: KbModelRef): void {
  if (!kb.embeddingModelId) {
    throw kbEmbeddingMissingError(kb);
  }
}

/** 只读知识库自身的 embedding_model_id；缺失或不可用时抛出带修复指引的 503。 */
export async function resolveKbEmbeddingModel(
  userId: string,
  kb: KbModelRef,
): Promise<ResolvedModelConfig> {
  if (!kb.embeddingModelId) {
    throw kbEmbeddingMissingError(kb);
  }
  try {
    return await resolveModelById(userId, kb.embeddingModelId, 'embedding');
  } catch (error) {
    if (error instanceof AppError && error.code === 'MODEL_CONFIG_INVALID') {
      throw new AppError({
        code: 'MODEL_CONFIG_INVALID',
        message:
          '当前知识库的索引模型不可用，请前往知识库设置重新选择已启用的嵌入模型；若没有可用模型，请先前往「模型服务」配置',
        status: 503,
        details: {
          reason: 'kb_embedding_model_unavailable',
          kb_id: kb.id ?? null,
          embedding_model_id: kb.embeddingModelId,
          guide_path: '/ai-services',
        },
      });
    }
    throw error;
  }
}

/** 文本理解模型：知识库 dataset_text_model_id 优先，缺省确定性自动选模。 */
export async function resolveKbTextModel(
  userId: string,
  kb: KbModelRef,
): Promise<ResolvedModelConfig> {
  const modelId = modelIdFromSettings(kb.settingsJson, SETTINGS_TEXT_MODEL_KEY);
  return modelId
    ? resolveModelById(userId, modelId, 'chat')
    : resolveAutoSelectedModel(userId, 'chat');
}

export async function resolveKbImageModel(
  userId: string,
  kb: KbModelRef,
): Promise<ResolvedModelConfig | null> {
  const modelId = modelIdFromSettings(kb.settingsJson, SETTINGS_IMAGE_MODEL_KEY);
  if (!modelId) return null;
  return resolveModelById(userId, modelId, 'image');
}
