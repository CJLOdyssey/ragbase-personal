import { describe, expect, it } from 'vitest';
import {
  buildKbModelOptions,
  kbModelOptionsByType,
  modelServiceLabel,
  resolveModelBrandKey,
} from '@/lib/ui/kb_models';

const services = [
  { id: 'svc-1', provider_key: 'deepseek', display_name: 'DeepSeek 主账号', base_url: null },
  {
    id: 'svc-2',
    provider_key: 'custom',
    display_name: '自建服务',
    base_url: 'http://localhost:11434/v1',
  },
];

describe('kb model option helpers', () => {
  it('resolves brand key from the owning model service first', () => {
    expect(resolveModelBrandKey({ name: 'qwen-max', service_id: 'svc-1' }, services)).toBe(
      'deepseek',
    );
    expect(resolveModelBrandKey({ name: 'llama3', service_id: 'svc-2' }, services)).toBe('ollama');
  });

  it('falls back to the model name when the service is unknown or missing', () => {
    expect(resolveModelBrandKey({ name: 'deepseek-chat', service_id: null }, services)).toBe(
      'deepseek',
    );
    expect(resolveModelBrandKey({ name: 'Qwen2.5-7B', service_id: 'missing' }, services)).toBe(
      'qwen',
    );
    expect(resolveModelBrandKey({ name: 'unknown-model' }, services)).toBe('');
  });

  it('exposes provider labels and builds typed options filtering invalid entries', () => {
    expect(modelServiceLabel({ service_id: 'svc-1' }, services)).toBe('DeepSeek 主账号');
    expect(modelServiceLabel({ service_id: null }, services)).toBe('');
    const options = buildKbModelOptions(
      [
        { id: 'm1', name: 'deepseek-chat', model_type: 'chat', service_id: 'svc-1' },
        { id: 'm2', name: 'bge-m3', model_type: 'embedding', service_id: 'svc-2' },
        { id: '', name: 'invalid', model_type: 'chat' },
      ],
      services,
    );
    expect(options).toEqual([
      {
        id: 'm1',
        name: 'deepseek-chat',
        type: 'chat',
        brandKey: 'deepseek',
        providerLabel: 'DeepSeek 主账号',
      },
      {
        id: 'm2',
        name: 'bge-m3',
        type: 'embedding',
        brandKey: 'ollama',
        providerLabel: '自建服务',
      },
    ]);
    expect(kbModelOptionsByType(options, 'chat').map((item) => item.id)).toEqual(['m1']);
    expect(kbModelOptionsByType(options, 'rerank')).toEqual([]);
  });
});
