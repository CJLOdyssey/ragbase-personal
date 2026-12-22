import { KnowledgeBasesClient } from './knowledge_bases_client';

export const dynamic = 'force-dynamic';

/** Knowledge-base list page (UI-03), backed by the real /api/v1/knowledge-bases endpoints. */
export default function KnowledgeBasesPage() {
  return <KnowledgeBasesClient />;
}
