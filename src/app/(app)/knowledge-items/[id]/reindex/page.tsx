import { KnowledgeItemReindexClient } from './knowledge_item_reindex_client';

export const dynamic = 'force-dynamic';

interface KnowledgeItemReindexPageProps {
  params: Promise<{ id: string }>;
}

/** Reindex settings/preview/confirm page (UI-07A) backed by real reindex API. */
export default async function KnowledgeItemReindexPage({ params }: KnowledgeItemReindexPageProps) {
  const { id } = await params;
  return <KnowledgeItemReindexClient documentId={id} />;
}
