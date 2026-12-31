import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';
import { getKnowledgeBase } from '@/lib/knowledge/service';
import { resolveRerankModel } from '@/lib/model/auto_select';
import type { ResolvedModelConfig } from '@/lib/model/service';
import { kbSearchModeToApiMode, parseKbSearchSettings } from '@/lib/retrieval/kb_search_config';
import { optimizeSearchQuery } from '@/lib/retrieval/query_optimize';
import { searchKnowledgeChunks } from '@/lib/retrieval/service';
import { getEffectiveRetrievalSettings } from '@/lib/settings/retrieval';
import { parseSearchRequest } from '@/lib/retrieval/validation';

export const dynamic = 'force-dynamic';

interface KnowledgeBaseSearchRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Runs non-streaming keyword/vector/hybrid retrieval against one owned active knowledge base.
 * Omitted top_k/threshold/search_mode default to the KB's saved settings.search when present,
 * otherwise to the user's application-level retrieval settings (which themselves fall back to
 * server RAG config); explicit request fields override. Saved rerank / embedding weight /
 * query-optimize settings all take effect on this route.
 */
export async function POST(
  request: Request,
  context: KnowledgeBaseSearchRouteContext,
): Promise<Response> {
  return runApiRoute(
    '/api/v1/knowledge-bases/{kbId}/search',
    'POST',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      assertWriteOrigin(request, { requireExplicit: true });
      const { id: rawKbId } = await context.params;
      const kbId = parseResourceId(rawKbId, 'kb_id');
      const rawBody = await parseJsonBody(request, z.unknown());
      const rag = getServerConfig().rag;

      // Ownership and active-state check returns 404 KB_NOT_FOUND for another
      // user's or deleted knowledge base before any model or retrieval call.
      const kb = await getKnowledgeBase(session.user.id, kbId);
      const kbSearch = parseKbSearchSettings(kb.settings);
      const retrievalSettings = await getEffectiveRetrievalSettings(session.user.id);
      const input = parseSearchRequest(rawBody, {
        topK: kbSearch.limit ?? rag.topK,
        threshold: kbSearch.similarity ?? retrievalSettings.similarity,
        ...(kbSearch.present
          ? { searchMode: kbSearchModeToApiMode(kbSearch.searchMode) }
          : {
              searchMode: kbSearchModeToApiMode(retrievalSettings.searchMode),
            }),
      });

      const originalQuery = input.query;
      let retrievalQuery = input.query;
      let rewrittenQuery: string | null = null;
      const usingOptimize = kbSearch.present
        ? kbSearch.usingQueryOptimize
        : retrievalSettings.usingExtensionQuery;
      const optimizeBackground = kbSearch.present
        ? kbSearch.queryOptimizeBg
        : retrievalSettings.extensionBg;
      if (usingOptimize && optimizeBackground.trim().length > 0) {
        const optimized = await optimizeSearchQuery({
          userId: session.user.id,
          query: input.query,
          background: optimizeBackground,
          modelId: retrievalSettings.extensionModelId,
          requestId,
          signal: request.signal,
        });
        if (optimized.optimized) {
          retrievalQuery = optimized.query;
          rewrittenQuery = optimized.query;
        }
      }

      const vectorWeight = kbSearch.embeddingWeight ?? retrievalSettings.embeddingWeight;
      const keywordWeight = 1 - vectorWeight;
      const requestedRerank = kbSearch.usingRerank ?? retrievalSettings.usingReRank;
      let rerankModel: ResolvedModelConfig | null = null;
      if (requestedRerank) {
        try {
          rerankModel = await resolveRerankModel(session.user.id, retrievalSettings.rerankModelId);
        } catch {
          rerankModel = null;
        }
      }
      const rerankEnabled = requestedRerank && rerankModel !== null;

      const result = await searchKnowledgeChunks({
        userId: session.user.id,
        kbIds: [kbId],
        query: retrievalQuery,
        originalQuery,
        rewrittenQuery,
        topK: input.top_k,
        threshold: input.threshold,
        searchMode: input.search_mode,
        keywordWeight,
        vectorWeight,
        requestId,
        signal: request.signal,
        rerank: {
          enabled: rerankEnabled,
          threshold: rag.rerankThreshold,
          timeoutMs: rag.rerankTimeoutMs,
          candidateLimit: kbSearch.rerankCandidateNum ?? retrievalSettings.rerankCandidateNum,
          weight: kbSearch.rerankWeight ?? retrievalSettings.rerankWeight,
          modelId: retrievalSettings.rerankModelId,
          ...(rerankModel !== null ? { model: rerankModel } : {}),
        },
        queryDecomposition: { enabled: rag.queryDecompositionEnabled },
      });

      return createJsonResponse({
        body: result,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
