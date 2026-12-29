import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';
import { getKnowledgeBase } from '@/lib/knowledge/service';
import { kbSearchModeToApiMode, parseKbSearchSettings } from '@/lib/retrieval/kb_search_config';
import { optimizeSearchQuery } from '@/lib/retrieval/query_optimize';
import { searchKnowledgeChunks } from '@/lib/retrieval/service';
import { parseSearchRequest } from '@/lib/retrieval/validation';

export const dynamic = 'force-dynamic';

interface KnowledgeBaseSearchRouteContext {
  params: Promise<{ id: string }>;
}

/**
 * Runs non-streaming keyword/vector/hybrid retrieval against one owned active knowledge base.
 * Omitted top_k/threshold/search_mode default to the KB's saved settings.search (fallback to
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
      const input = parseSearchRequest(rawBody, {
        topK: kbSearch.limit ?? rag.topK,
        threshold: kbSearch.similarity ?? rag.similarityThreshold,
        ...(kbSearch.present ? { searchMode: kbSearchModeToApiMode(kbSearch.searchMode) } : {}),
      });

      const originalQuery = input.query;
      let retrievalQuery = input.query;
      let rewrittenQuery: string | null = null;
      if (kbSearch.usingQueryOptimize) {
        const optimized = await optimizeSearchQuery({
          userId: session.user.id,
          query: input.query,
          background: kbSearch.queryOptimizeBg,
          requestId,
          signal: request.signal,
        });
        if (optimized.optimized) {
          retrievalQuery = optimized.query;
          rewrittenQuery = optimized.query;
        }
      }

      const vectorWeight = kbSearch.embeddingWeight ?? rag.hybridVectorWeight;
      const keywordWeight =
        kbSearch.embeddingWeight !== null
          ? 1 - kbSearch.embeddingWeight
          : rag.hybridKeywordWeight;
      const rerankEnabled = kbSearch.usingRerank ?? rag.rerankEnabled;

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
          candidateLimit: kbSearch.rerankCandidateNum ?? rag.rerankCandidateLimit,
          ...(kbSearch.rerankWeight !== null ? { weight: kbSearch.rerankWeight } : {}),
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
