import { ItemDetailClient } from './item_detail_client';

export const dynamic = 'force-dynamic';

interface ItemDetailPageProps {
  params: Promise<{ id: string; itemId: string }>;
  searchParams: Promise<{ chunk?: string; edit?: string }>;
}

/** Knowledge-base item detail page (#/knowledge-bases/:id/items/:itemId) backed by real document/chunk APIs. */
export default async function ItemDetailPage({ params, searchParams }: ItemDetailPageProps) {
  const { id, itemId } = await params;
  const { chunk, edit } = await searchParams;
  return (
    <ItemDetailClient
      kbId={id}
      itemId={itemId}
      initialChunk={chunk ?? null}
      initialEdit={edit === '1'}
    />
  );
}
