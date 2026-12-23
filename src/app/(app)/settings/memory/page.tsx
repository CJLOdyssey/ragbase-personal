import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { getSessionLookup } from '@/lib/auth/session';
import { getMemorySettings, listMemories } from '@/lib/memory/service';
import { getTrashOverview } from '@/lib/trash/service';
import { SettingsMemoryClient } from './settings_memory_client';

export const metadata: Metadata = {
  title: '长期记忆',
  description: '管理在对话中参考的长期记忆。',
};

export const dynamic = 'force-dynamic';

/** Authenticated long-term-memory page backed by the real memory APIs. */
export default async function SettingsMemoryPage() {
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (!lookup.user) {
    redirect('/login');
  }
  const [memorySettings, memories, trash] = await Promise.all([
    getMemorySettings(lookup.user.id),
    listMemories(lookup.user.id),
    getTrashOverview(lookup.user.id),
  ]);
  return (
    <SettingsMemoryClient
      initialMasterEnabled={memorySettings.enabled}
      initialMemories={memories.map((memory) => ({
        id: memory.id,
        content: memory.content,
        enabled: memory.enabled,
        created_at: memory.created_at,
        updated_at: memory.updated_at,
      }))}
      initialTrashCount={trash.counts.total}
    />
  );
}
