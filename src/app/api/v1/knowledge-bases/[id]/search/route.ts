import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';
import { getKnowledgeBase } from '@/lib/knowledge/service';
import { resolveRerankModel } from '@/lib/model/auto_select';
import type { ResolvedModelConfig } from '@/lib/model/service';
import { optimizeSearchQuery } from '@/lib/retrieval/query_optimize';
import { searchKnowledgeChunks } from '@/lib/retrieval/service';
import { getEffectiveRetrievalSettings } from '@/lib/settings/retrieval';
import { parseSearchRequest, retrievalSearchModeToSearchMode } from '@/lib/retrieval/validation';

export const dynamic = 'force-dynamic';

interface KnowledgeBaseSearchRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Runs non-streaming keyword/vector/hybrid retrieval against one owned active knowledge base.
 * Omitted top_k/threshold/search_mode default to the user's application-level retrieval
 * settings (which themselves fall back to server RAG config). The optional 11 FastGPT-aligned
 * search-test form fields override those settings for this request only; nothing is persisted
 * on the knowledge base (`settings.search` is ignored).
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
      await getKnowledgeBase(session.user.id, kbId);
      const retrievalSettings = await getEffectiveRetrievalSettings(session.user.id);
      const input = parseSearchRequest(rawBody, {
        topK: rag.topK,
        threshold: retrievalSettings.similarity,
        searchMode: retrievalSearchModeToSearchMode(retrievalSettings.searchMode),
      });

      const originalQuery = input.query;
      let retrievalQuery = input.query;
      let rewrittenQuery: string | null = null;
      const usingOptimize = input.using_extension_query ?? retrievalSettings.usingExtensionQuery;
      const optimizeBackground = input.extension_bg ?? retrievalSettings.extensionBg;
      const extensionModelId =
        input.extension_model_id !== undefined
          ? input.extension_model_id
          : retrievalSettings.extensionModelId;
      if (usingOptimize && optimizeBackground.trim().length > 0) {
        const optimized = await optimizeSearchQuery({
          userId: session.user.id,
          query: input.query,
          background: optimizeBackground,
          modelId: extensionModelId,
          requestId,
          signal: request.signal,
        });
        if (optimized.optimized) {
          retrievalQuery = optimized.query;
          rewrittenQuery = optimized.query;
        }
      }

      const vectorWeight = input.embedding_weight ?? retrievalSettings.embeddingWeight;
      const keywordWeight = 1 - vectorWeight;
      const requestedRerank = input.using_rerank ?? retrievalSettings.usingReRank;
      const rerankModelId =
        input.rerank_model_id !== undefined
          ? input.rerank_model_id
          : retrievalSettings.rerankModelId;
      let rerankModel: ResolvedModelConfig | null = null;
      if (requestedRerank) {
        try {
          rerankModel = await resolveRerankModel(session.user.id, rerankModelId);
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
          candidateLimit: input.rerank_candidate_num ?? retrievalSettings.rerankCandidateNum,
          weight: input.rerank_weight ?? retrievalSettings.rerankWeight,
          modelId: rerankModelId,
          ...(rerankModel !== null ? { model: rerankModel } : {}),
        },
        queryDecomposition: { enabled: rag.queryDecompositionEnabled },
        limitTokens: input.limit ?? retrievalSettings.limit,
      });

      return createJsonResponse({
        body: result,
        requestId,
        setCookies: session.setCookies,
      });
    },
  );
}
