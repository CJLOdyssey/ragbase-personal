import 'server-only';
import { resolveBoundModel, resolveModelById, type ResolvedModelConfig } from './service';
import { SETTINGS_IMAGE_MODEL_KEY, SETTINGS_TEXT_MODEL_KEY } from '@/lib/knowledge/settings_keys';

export interface KbModelRef {
  embeddingModelId: string | null;
  settingsJson: unknown;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function modelIdFromSettings(settings: unknown, key: string): string | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null;
  const raw = (settings as Record<string, unknown>)[key];
  return typeof raw === 'string' && UUID_PATTERN.test(raw) ? raw.toLowerCase() : null;
}

/** 参考实现 semantics: pinned KB model first, otherwise system default binding. */
export async function resolveKbEmbeddingModel(
  userId: string,
  kb: KbModelRef,
): Promise<ResolvedModelConfig> {
  return kb.embeddingModelId
    ? resolveModelById(userId, kb.embeddingModelId, 'embedding')
    : resolveBoundModel(userId, 'embedding');
}

export async function resolveKbTextModel(
  userId: string,
  kb: KbModelRef,
): Promise<ResolvedModelConfig> {
  const modelId = modelIdFromSettings(kb.settingsJson, SETTINGS_TEXT_MODEL_KEY);
  return modelId ? resolveModelById(userId, modelId, 'chat') : resolveBoundModel(userId, 'chat');
}

export async function resolveKbImageModel(
  userId: string,
  kb: KbModelRef,
): Promise<ResolvedModelConfig | null> {
  const modelId = modelIdFromSettings(kb.settingsJson, SETTINGS_IMAGE_MODEL_KEY);
  if (!modelId) return null;
  return resolveModelById(userId, modelId, 'image');
}
