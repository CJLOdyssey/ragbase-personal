import { KnowledgeBaseImportClient } from './knowledge_base_import_client';
import { importSourceFromQuery } from '@/lib/ui/kb_import';

export const dynamic = 'force-dynamic';

interface KnowledgeBaseImportPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ source?: string }>;
}

/** Knowledge-base import wizard (UI-05), backed by the real upload/import APIs. */
export default async function KnowledgeBaseImportPage({
  params,
  searchParams,
}: KnowledgeBaseImportPageProps) {
  const { id } = await params;
  const { source } = await searchParams;
  return <KnowledgeBaseImportClient kbId={id} initialSource={importSourceFromQuery(source)} />;
}
