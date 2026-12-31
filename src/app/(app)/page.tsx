import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { HomeClient } from './home_client';
import { getSessionLookup } from '@/lib/auth/session';
import { listKnowledgeBases } from '@/lib/knowledge/service';
import { listModelServices, listModels } from '@/lib/model/service';
import { resolveModelBrandKey } from '@/lib/ui/kb_models';
import { findAutoSelectedModelId } from '@/lib/model/auto_select';
import { getGeneralSettings } from '@/lib/settings/general';
import { getPublicSiteConfig } from '@/lib/site_config/service';
import type { HomeKnowledgeBase, HomeModelOption, HomeSendMode } from '@/lib/ui/chat_home';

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

  const [kbPage, defaultChatModelId, models, services, settings, siteConfig] = await Promise.all([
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
    getPublicSiteConfig(),
  ]);

  const knowledgeBases: HomeKnowledgeBase[] = kbPage.items.map((item) => ({
    id: item.id,
    name: item.name,
  }));
  const chatModels: HomeModelOption[] = models
    .filter((model) => model.enabled && model.model_type === 'chat')
    .map((model) => ({
      id: model.id,
      name: model.name,
      brandKey: resolveModelBrandKey(model, services) || undefined,
    }));
  const boundChatModel = chatModels.find((model) => model.id === defaultChatModelId);

  return (
    <HomeClient
      knowledgeBases={knowledgeBases}
      chatModels={chatModels}
      chatModelId={boundChatModel?.id ?? null}
      chatModelName={boundChatModel?.name ?? null}
      sendMode={(settings.send_mode === 'ctrl_enter' ? 'ctrl_enter' : 'enter') as HomeSendMode}
      logoUrl={siteConfig.logo_url}
    />
  );
}
