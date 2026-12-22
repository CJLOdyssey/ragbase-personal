import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { HomeClient } from './home_client';
import { getSessionLookup } from '@/lib/auth/session';
import { listKnowledgeBases } from '@/lib/knowledge/service';
import { getModelBindings, listModels } from '@/lib/model/service';
import { getGeneralSettings } from '@/lib/settings/general';
import { getPublicSiteConfig } from '@/lib/site_config/service';
import type { HomeKnowledgeBase, HomeSendMode } from '@/lib/ui/chat_home';

export const dynamic = 'force-dynamic';

/** Home / new chat page backed by real knowledge bases and model bindings. */
export default async function HomePage() {
  const requestHeaders = new Headers(await headers());
  const lookup = await getSessionLookup(
    new Request('http://internal.local/', { headers: requestHeaders }),
  );
  if (!lookup.user) {
    redirect('/login');
  }

  const [kbPage, bindings, models, settings, siteConfig] = await Promise.all([
    listKnowledgeBases(lookup.user.id, { page: 1, page_size: 100, q: null }),
    getModelBindings(lookup.user.id),
    listModels(lookup.user.id),
    getGeneralSettings(lookup.user.id),
    getPublicSiteConfig(),
  ]);

  const knowledgeBases: HomeKnowledgeBase[] = kbPage.items.map((item) => ({
    id: item.id,
    name: item.name,
  }));
  const boundChatModel = bindings.chat
    ? models.find(
        (model) => model.id === bindings.chat && model.enabled && model.model_type === 'chat',
      )
    : undefined;

  return (
    <HomeClient
      knowledgeBases={knowledgeBases}
      chatModelName={boundChatModel?.name ?? null}
      sendMode={(settings.send_mode === 'ctrl_enter' ? 'ctrl_enter' : 'enter') as HomeSendMode}
      logoUrl={siteConfig.logo_url}
    />
  );
}
