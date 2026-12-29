import { z } from 'zod';
import { assertWriteOrigin, createJsonResponse, parseJsonBody } from '@/lib/auth/http';
import { requireAuthenticatedUser } from '@/lib/auth/session';
import { getServerConfig } from '@/lib/config/server';
import { runApiRoute } from '@/lib/http/api_route';
import { parseResourceId } from '@/lib/knowledge/validation';
import { getKnowledgeBase } from '@/lib/knowledge/service';
import { searchKnowledgeChunks } from '@/lib/retrieval/service';
import { parseSearchRequest } from '@/lib/retrieval/validation';

export const dynamic = 'force-dynamic';

interface KnowledgeBaseSearchRouteContext {
  params: Promise<{ id: string }>;
}

/** Runs non-streaming keyword/vector/hybrid retrieval against one owned active knowledge base. */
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
      const input = parseSearchRequest(rawBody, {
        topK: rag.topK,
        threshold: rag.similarityThreshold,
      });

      // Ownership and active-state check returns 404 KB_NOT_FOUND for another
      // user's or deleted knowledge base before any model or retrieval call.
      await getKnowledgeBase(session.user.id, kbId);

      const result = await searchKnowledgeChunks({
        userId: session.user.id,
        kbIds: [kbId],
        query: input.query,
        topK: input.top_k,
        threshold: input.threshold,
        searchMode: input.search_mode,
        keywordWeight: rag.hybridKeywordWeight,
        vectorWeight: rag.hybridVectorWeight,
        requestId,
        signal: request.signal,
        rerank: {
          enabled: rag.rerankEnabled,
          threshold: rag.rerankThreshold,
          timeoutMs: rag.rerankTimeoutMs,
          candidateLimit: rag.rerankCandidateLimit,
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
