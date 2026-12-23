import type { Metadata } from 'next';
import { UsageClient } from './usage_client';

export const metadata: Metadata = {
  title: '用量统计',
  description: '查看当前账号的模型调用次数与 Token 用量。',
};

/** Authenticated usage dashboard backed by the real usage summary API. */
export default function UsagePage() {
  return <UsageClient />;
}
