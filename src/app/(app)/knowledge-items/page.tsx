import { KnowledgeItemsClient } from './knowledge_items_client';

export const dynamic = 'force-dynamic';

/** Global knowledge-items management page (UI-06), backed by real document APIs. */
export default function KnowledgeItemsPage() {
  return <KnowledgeItemsClient />;
}
