import { requireAuthenticatedUser } from '@/lib/auth/session';
import { buildXlsx } from '@/lib/export/xlsx';
import { getLogger } from '@/lib/logger';
import { runApiRoute } from '@/lib/http/api_route';
import { listDocumentChunks } from '@/lib/ingestion/chunks';
import { getDocument } from '@/lib/ingestion/documents';
import { parseResourceId } from '@/lib/ingestion/validation';

export const dynamic = 'force-dynamic';

interface DocumentChunkExportContext {
  params: Promise<{ id: string }>;
}

/** 导出上限与 FastGPT 保持一致，避免一次导出把内存打满。 */
const EXPORT_LIMIT = 50000;

/**
 * 导出一份资料的已启用分块为 XLSX（表头 q/a，单表 Data）。
 * 本项目分块是纯文本，没有问答对，因此 q 列留空、a 列写分块正文。
 */
export async function GET(
  request: Request,
  context: DocumentChunkExportContext,
): Promise<Response> {
  return runApiRoute(
    '/api/v1/documents/{id}/chunks/export',
    'GET',
    request,
    async ({ requestId }) => {
      const session = await requireAuthenticatedUser(request);
      const { id } = await context.params;
      const documentId = parseResourceId(id, 'id');
      const document = await getDocument(session.user.id, documentId);
      const rows: string[][] = [['q', 'a']];
      let page = 1;
      let exported = 0;
      for (;;) {
        const result = await listDocumentChunks(session.user.id, documentId, {
          page,
          page_size: 500,
        });
        if (result.items.length === 0) break;
        for (const chunk of result.items) {
          if (exported >= EXPORT_LIMIT) break;
          if (!chunk.enabled) continue;
          rows.push(['', chunk.text]);
          exported += 1;
        }
        if (exported >= EXPORT_LIMIT || !result.pagination.has_more) break;
        page += 1;
      }
      if (exported === 0) {
        getLogger().warn({
          event: 'document.chunks_export_empty',
          msg: 'no enabled chunk to export',
          request_id: requestId,
          actor_user_id: session.user.id,
          document_id: documentId,
        });
      }
      const workbook = buildXlsx({ name: 'Data', rows });
      const filename = `${document.name}.xlsx`;
      getLogger().info({
        event: 'document.chunks_export',
        msg: 'chunks exported as xlsx',
        request_id: requestId,
        actor_user_id: session.user.id,
        document_id: documentId,
        kb_id: document.kb_id,
        chunk_count: exported,
      });
      return new Response(new Uint8Array(workbook), {
        status: 200,
        headers: {
          'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'content-disposition': `attachment; filename="${encodeURIComponent(filename)}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'cache-control': 'no-store',
        },
      });
    },
  );
}
