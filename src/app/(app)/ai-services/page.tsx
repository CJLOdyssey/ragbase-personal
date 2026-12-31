import type { Metadata } from 'next';
import { AiServicesClient } from './ai_services_client';

export const metadata: Metadata = {
  title: '模型服务',
  description: '配置模型服务商与模型。',
};

/** Model services single-page workspace (provider list, models, keys and connection checks). */
export default function AiServicesPage() {
  return <AiServicesClient />;
}
