import { KnowledgeItemDetailClient } from './knowledge_item_detail_client';

export const dynamic = 'force-dynamic';

interface KnowledgeItemDetailPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ job?: string | string[] }>;
}

/** Knowledge-item detail page (UI-07) backed by real document/chunk APIs. */
export default async function KnowledgeItemDetailPage({
  params,
  searchParams,
}: KnowledgeItemDetailPageProps) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const jobValue = Array.isArray(query.job) ? query.job[0] : query.job;
  return <KnowledgeItemDetailClient documentId={id} initialJobId={jobValue ?? null} />;
}
