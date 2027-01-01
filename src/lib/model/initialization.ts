import 'server-only';
import { eq } from 'drizzle-orm';
import { getServerConfig } from '@/lib/config/server';
import { getDb } from '@/lib/db/client';
import { auditLogs, models, modelServiceEndpoints, modelServices, users } from '@/lib/db/schema';
import { encryptApiKey, getApiKeyLast4 } from './encryption';
import type { ModelType } from './validation';
import { normalizeBaseUrl } from './validation';

interface PresetSpec {
  providerKey: string;
  baseUrl: string;
  apiKey: string;
  modelName: string;
  modelType: ModelType;
}

const PROVIDER_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

function presetDisplayName(providerKey: string): string {
  if (providerKey === 'amd') {
    return 'AMD';
  }
  if (providerKey === 'teleai') {
    return '天翼 AI';
  }
  return providerKey.slice(0, 80);
}

function normalizePresetProvider(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (value.length === 0 || value.length > 40 || !PROVIDER_KEY_PATTERN.test(value)) {
    return null;
  }
  return value;
}

function normalizePresetBaseUrl(raw: string): string | null {
  try {
    return normalizeBaseUrl(raw);
  } catch {
    return null;
  }
}

function collectPresetSpecs(): PresetSpec[] {
  const config = getServerConfig();
  const specs: PresetSpec[] = [];

  const pushPreset = (input: {
    provider?: string;
    baseUrl?: string;
    apiKey?: string;
    modelName?: string;
    modelType: ModelType;
  }) => {
    if (!input.provider || !input.baseUrl || !input.apiKey || !input.modelName) {
      return;
    }
    const providerKey = normalizePresetProvider(input.provider);
    const baseUrl = normalizePresetBaseUrl(input.baseUrl);
    const modelName = input.modelName.trim();
    if (!providerKey || !baseUrl || modelName.length === 0) {
      return;
    }
    specs.push({
      providerKey,
      baseUrl,
      apiKey: input.apiKey,
      modelName: modelName.slice(0, 160),
      modelType: input.modelType,
    });
  };

  pushPreset({
    provider: config.ai.primary.provider,
    baseUrl: config.ai.primary.baseUrl,
    apiKey: config.ai.primary.apiKey,
    modelName: config.ai.primary.chatModel,
    modelType: 'chat',
  });
  pushPreset({
    provider: config.ai.embedding.provider,
    baseUrl: config.ai.embedding.baseUrl,
    apiKey: config.ai.embedding.apiKey,
    modelName: config.ai.embedding.model,
    modelType: 'embedding',
  });
  return specs;
}

/**
 * Initializes preset provider/model rows for script-driven evaluation accounts.
 *
 * Runs only when the user has no `model_services` rows at all (including
 * soft-deleted rows), so deleting every provider never resurrects presets and
 * existing user configuration is never overwritten. Each provider and key is
 * decrypted only at call time and stored solely as AES-256-GCM ciphertext.
 */
export async function initializeDefaultModelsForNewUser(
  userId: string,
  options: { ipHash?: string | null } = {},
): Promise<{ initialized: boolean }> {
  const specs = collectPresetSpecs();
  if (specs.length === 0) {
    return { initialized: false };
  }
  return getDb().transaction(async (tx) => {
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1)
      .for('update');
    if (!user) {
      throw new Error('User not found for model preset initialization');
    }
    const [existingService] = await tx
      .select({ id: modelServices.id })
      .from(modelServices)
      .where(eq(modelServices.userId, userId))
      .limit(1);
    if (existingService) {
      return { initialized: false };
    }

    const serviceMap = new Map<
      string,
      { id: string; providerKey: string; baseUrl: string; apiKey: string }
    >();
    const modelMap = new Map<string, string>();
    let initialized = false;

    for (const spec of specs) {
      const serviceKey = `${spec.providerKey}\u0000${spec.baseUrl}`;
      let service = serviceMap.get(serviceKey);
      if (service) {
        if (service.apiKey !== spec.apiKey) {
          // Conflicting credentials for the same provider/base URL are skipped
          // rather than silently using the wrong key.
          continue;
        }
      } else {
        const ciphertext = encryptApiKey(spec.apiKey);
        const [created] = await tx
          .insert(modelServices)
          .values({
            userId,
            providerKey: spec.providerKey,
            displayName: presetDisplayName(spec.providerKey),
            baseUrl: spec.baseUrl,
            apiKeyCiphertext: ciphertext,
            apiKeyLast4: getApiKeyLast4(spec.apiKey),
            status: 'active',
            lastTestStatus: 'untested',
          })
          .returning({ id: modelServices.id });
        if (!created) {
          throw new Error('Failed to initialize preset model service');
        }
        await tx.insert(modelServiceEndpoints).values({
          userId,
          serviceId: created.id,
          type: 'openai-chat',
          baseUrl: spec.baseUrl,
          isDefaultChat: true,
        });
        service = {
          id: created.id,
          providerKey: spec.providerKey,
          baseUrl: spec.baseUrl,
          apiKey: spec.apiKey,
        };
        serviceMap.set(serviceKey, service);
        await tx.insert(auditLogs).values({
          actorUserId: userId,
          targetUserId: userId,
          action: 'model.api_key_update',
          resourceType: 'model_service',
          resourceId: created.id,
          metadataJson: {
            operation: 'preset_init',
            provider_key: spec.providerKey,
          },
          ipHash: options.ipHash ?? null,
        });
      }

      const modelKey = `${service.id}\u0000${spec.modelType}\u0000${spec.modelName}`;
      let modelId = modelMap.get(modelKey);
      if (!modelId) {
        const [createdModel] = await tx
          .insert(models)
          .values({
            userId,
            serviceId: service.id,
            name: spec.modelName,
            modelType: spec.modelType,
            capabilitiesJson: spec.modelType === 'chat' ? { streaming: true } : {},
            enabled: true,
          })
          .returning({ id: models.id });
        if (!createdModel) {
          throw new Error('Failed to initialize preset model');
        }
        modelId = createdModel.id;
        modelMap.set(modelKey, modelId);
      }

      initialized = true;
    }

    return { initialized };
  });
}
