'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { PageErrorState } from '@/components/ui/page_error_state';
import { useToast } from '@/components/ui/toast';
import { ApiError, apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import type { ModelDto, ModelServiceDto } from '@/lib/ui/ai_services';
import { ModelServiceWorkspace } from './model_service_workspace';
import './model_service.css';

function detailedErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const details = error.details as { issues?: unknown } | undefined;
    const issues = details?.issues;
    if (Array.isArray(issues) && issues.length > 0) {
      const first = issues[0] as { message?: unknown };
      if (typeof first?.message === 'string' && first.message.trim()) {
        return first.message;
      }
    }
    return error.message || fallback;
  }
  return getApiErrorMessage(error, fallback);
}

/** 模型服务：锁定原型的服务商单页工作区，所有动作走真实接口。 */
export function AiServicesClient() {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [services, setServices] = useState<ModelServiceDto[]>([]);
  const [models, setModels] = useState<ModelDto[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [pendingEditModelId, setPendingEditModelId] = useState<string | null>(null);
  const refreshSeqRef = useRef(0);

  const refreshAll = useCallback(async (): Promise<void> => {
    const seq = ++refreshSeqRef.current;
    const [nextServices, nextModels] = await Promise.all([
      apiRequest<ModelServiceDto[]>('/api/v1/model-services'),
      apiRequest<ModelDto[]>('/api/v1/models'),
    ]);
    if (seq !== refreshSeqRef.current) return;
    setServices(nextServices);
    setModels(nextModels);
    setSelectedId((current) =>
      current && nextServices.some((service) => service.id === current)
        ? current
        : (nextServices[0]?.id ?? ''),
    );
  }, []);

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      await refreshAll();
    } catch (error) {
      setLoadError(detailedErrorMessage(error, '加载模型服务失败，请稍后重试'));
    } finally {
      setLoading(false);
    }
  }, [refreshAll]);

  useEffect(() => {
    const timer = window.setTimeout(() => void loadInitial(), 0);
    return () => window.clearTimeout(timer);
  }, [loadInitial]);

  const selectService = useCallback((id: string) => {
    setSelectedId(id);
  }, []);

  const deepLinkModelRef = useRef(false);
  useEffect(() => {
    if (deepLinkModelRef.current || models.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const modelId = params.get('model');
    if (!modelId) return;
    deepLinkModelRef.current = true;
    const target = models.find((item) => item.id === modelId);
    queueMicrotask(() => {
      if (!target) {
        showToast('未找到要配置的模型，可能已被删除', 'error');
        return;
      }
      selectService(target.service_id);
      setPendingEditModelId(target.id);
    });
  }, [models, selectService, showToast]);

  if (loading) {
    return (
      <div className="page-shell ms-page-shell">
        <div className="page-shell__panel">
          <div className="psai-page">
            <div className="psai-card">
              <div className="msc">
                <div className="msc-app">
                  <main className="msc-detail">
                    <div className="msc-detail-scroll">
                      <div className="msc-empty" role="status">
                        正在加载模型服务…
                      </div>
                    </div>
                  </main>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="page-shell ms-page-shell">
        <div className="page-shell__panel">
          <div className="psai-page">
            <div className="psai-card">
              <div className="msc">
                <div className="msc-app">
                  <main className="msc-detail">
                    <div className="msc-detail-scroll">
                      <PageErrorState
                        title="模型服务加载失败"
                        message={loadError}
                        onRetry={() => void loadInitial()}
                      />
                    </div>
                  </main>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page-shell ms-page-shell">
      <div className="page-shell__panel">
        <div className="psai-page">
          <div className="psai-card">
            <ModelServiceWorkspace
              services={services}
              models={models}
              selectedServiceId={
                selectedId && services.some((service) => service.id === selectedId)
                  ? selectedId
                  : (services[0]?.id ?? '')
              }
              onSelectService={selectService}
              refreshAll={refreshAll}
              showToast={showToast}
              pendingEditModelId={pendingEditModelId}
              onPendingEditHandled={() => setPendingEditModelId(null)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
