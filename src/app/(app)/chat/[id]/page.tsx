import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { ChatClient } from './chat_client';
import { getSessionLookup } from '@/lib/auth/session';
import { getChatSessionDetail } from '@/lib/chat/service';
import { listKnowledgeBases } from '@/lib/knowledge/service';
import { getMemorySettings, listMemories } from '@/lib/memory/service';
import { listModelServices, listModels } from '@/lib/model/service';
import { resolveModelBrandKey } from '@/lib/ui/kb_models';
import { findAutoSelectedModelId } from '@/lib/model/auto_select';
import { getGeneralSettings } from '@/lib/settings/general';
import { AppError } from '@/lib/errors/app_error';
import type { ChatRunItem, ChatSessionItem } from '@/lib/ui/chat_page';
import type { HomeModelOption, HomeSendMode } from '@/lib/ui/chat_home';

export const dynamic = 'force-dynamic';

interface ChatPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/** Real chat session page: persisted runs, retrieval citations, feedback and SSE composer. */
export default async function ChatPage({ params, searchParams }: ChatPageProps) {
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (!lookup.user) {
    redirect('/login');
  }

  const { id } = await params;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    notFound();
  }

  let detail: Awaited<ReturnType<typeof getChatSessionDetail>>;
  try {
    detail = await getChatSessionDetail(lookup.user.id, id);
  } catch (error) {
    if (
      error instanceof AppError &&
      (error.status === 404 || error.code === 'CHAT_SESSION_NOT_FOUND')
    ) {
      notFound();
    }
    throw error;
  }

  const [kbPage, defaultChatModelId, models, services, settings, memories, memorySettings, query] =
    await Promise.all([
      listKnowledgeBases(lookup.user.id, {
        page: 1,
        page_size: 100,
        q: null,
        sort: 'updated_desc',
      }),
      findAutoSelectedModelId(lookup.user.id, 'chat'),
      listModels(lookup.user.id),
      listModelServices(lookup.user.id),
      getGeneralSettings(lookup.user.id),
      listMemories(lookup.user.id),
      getMemorySettings(lookup.user.id),
      searchParams,
    ]);

  const knowledgeBases = kbPage.items.map((item) => ({ id: item.id, name: item.name }));
  const chatModels: HomeModelOption[] = models
    .filter((model) => model.enabled && model.model_type === 'chat')
    .map((model) => ({
      id: model.id,
      name: model.name,
      brandKey: resolveModelBrandKey(model, services) || undefined,
    }));
  const boundChatModel = chatModels.find((model) => model.id === defaultChatModelId);
  const enabledMemories = memorySettings.enabled
    ? memories.filter((memory) => memory.enabled).map((memory) => memory.content)
    : [];

  const initialAsk = Array.isArray(query.ask) ? (query.ask[0] ?? null) : (query.ask ?? null);
  const initialAttachments = Array.isArray(query.attachments)
    ? query.attachments.join(',')
    : (query.attachments ?? null);

  return (
    <ChatClient
      session={detail.session as ChatSessionItem}
      initialRuns={detail.runs as ChatRunItem[]}
      knowledgeBases={knowledgeBases}
      chatModels={chatModels}
      chatModelId={boundChatModel?.id ?? null}
      chatModelName={boundChatModel?.name ?? null}
      sendMode={(settings.send_mode === 'ctrl_enter' ? 'ctrl_enter' : 'enter') as HomeSendMode}
      memoryContents={enabledMemories}
      initialAsk={initialAsk}
      initialAttachments={initialAttachments}
    />
  );
}
