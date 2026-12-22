import { KnowledgeBaseDetailClient } from './knowledge_base_detail_client';

export const dynamic = 'force-dynamic';

interface KnowledgeBaseDetailPageProps {
  params: Promise<{ id: string }>;
}

/** Knowledge-base detail page (UI-04), backed by the real KB/document/search APIs. */
export default async function KnowledgeBaseDetailPage({ params }: KnowledgeBaseDetailPageProps) {
  const { id } = await params;
  return <KnowledgeBaseDetailClient kbId={id} />;
}
