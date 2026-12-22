import type { Metadata } from 'next';
import { AiServicesClient } from './ai_services_client';

export const metadata: Metadata = {
  title: '模型服务',
  description: '配置模型服务商、模型与默认绑定。',
};

/** Model services workspace with master-detail providers and default model roles. */
export default function AiServicesPage() {
  return <AiServicesClient />;
}
