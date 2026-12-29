import { resolveEffectiveChunkParams, type ImportParams } from '@/lib/shared/import_params';
import {
  chunkDocument,
  hashChunkText,
  normalizeChunkMetadata,
  type ChunkMetadata,
  type DocumentChunk,
  type ParsedTextBlock,
} from './chunking';

const URL_PATTERN = /https?:\/\/[^\s<>"')]+/giu;
const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu;

/** Local text preprocessing toggles exposed by the import wizard (文本预处理规则). */
export function preprocessImportText(text: string, params: ImportParams): string {
  let result = text.replace(/\r\n?/g, '\n');
  if (params.pre_clean_space) {
    result = result.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n');
  }
  if (params.pre_remove_url) {
    result = result.replace(URL_PATTERN, ' ').replace(EMAIL_PATTERN, ' ');
    if (params.pre_clean_space) {
      result = result.replace(/[ \t]+/g, ' ');
    }
  }
  if (params.pre_trim_empty) {
    result = result
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .join('\n');
  }
  return result.trim();
}

function sliceBlockBySize(
  text: string,
  metadata: ChunkMetadata,
  chunkSize: number,
  chunkOverlap: number,
  startIndex: number,
): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  const value = text.trim();
  if (!value) return chunks;
  let start = 0;
  while (start < value.length) {
    const window = value.slice(start, start + chunkSize).trim();
    if (window) {
      chunks.push({
        chunk_index: startIndex + chunks.length,
        text: window,
        content_hash: hashChunkText(window),
        metadata: { ...metadata },
      });
    }
    if (start + chunkSize >= value.length) break;
    const next = start + chunkSize - chunkOverlap;
    start = next > start ? next : start + chunkSize;
  }
  return chunks;
}

/** 语义边界：句末标点（中英文）与换行优先于固定长度切断，再由分块上限兜底。 */
const SENTENCE_BOUNDARY_PATTERN = /(?<=[。！？!?；;])|\n+/u;
const MARKDOWN_HEADING_PATTERN = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

function chunkBySeparator(
  blocks: ParsedTextBlock[],
  separator: string | RegExp,
  chunkSize: number,
  chunkOverlap: number,
): DocumentChunk[] {
  const chunks: DocumentChunk[] = [];
  const push = (text: string, metadata: ChunkMetadata) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    chunks.push({
      chunk_index: chunks.length,
      text: trimmed,
      content_hash: hashChunkText(trimmed),
      metadata: { ...metadata },
    });
  };
  for (const block of blocks) {
    const metadata = normalizeChunkMetadata(block.metadata);
    const segments = block.text
      .split(separator)
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0);
    let current = '';
    const flush = () => {
      if (!current) return;
      push(current, metadata);
      const tail = chunkOverlap > 0 ? current.slice(-chunkOverlap) : '';
      current = '';
      return tail;
    };
    let overlapTail = '';
    for (const segment of segments) {
      if (segment.length > chunkSize) {
        const tail = flush();
        overlapTail = typeof tail === 'string' ? tail : '';
        if (overlapTail) {
          push(overlapTail, metadata);
        }
        const sliced = sliceBlockBySize(segment, metadata, chunkSize, chunkOverlap, 0);
        for (const item of sliced) {
          chunks.push({ ...item, chunk_index: chunks.length });
        }
        overlapTail = '';
        continue;
      }
      const candidate = current
        ? `${current}\n${segment}`
        : overlapTail
          ? `${overlapTail}\n${segment}`
          : segment;
      if (current && candidate.length > chunkSize) {
        const tail = flush();
        overlapTail = typeof tail === 'string' ? tail : '';
        current = overlapTail ? `${overlapTail}\n${segment}` : segment;
      } else {
        current = candidate;
        overlapTail = '';
      }
    }
    push(current, metadata);
  }
  return chunks;
}

/**
 * Applies 对齐参考实现 trigger, split mode and preprocessing rules before
 * producing citation-ready chunks.
 */
export function chunkWithImportParams(
  blocks: ParsedTextBlock[],
  params: ImportParams,
): DocumentChunk[] {
  const effective = resolveEffectiveChunkParams(params);
  const preparedBlocks: ParsedTextBlock[] = blocks
    .map((block) => ({
      text: preprocessImportText(block.text, params),
      metadata: block.metadata,
    }))
    .filter((block) => block.text.length > 0);
  if (preparedBlocks.length === 0) return [];

  const joined = preparedBlocks
    .map((block) => block.text)
    .join('\n\n')
    .trim();
  if (!joined) return [];

  // F02: minSize only splits when trimmed text length reaches/exceeds threshold.
  if (params.chunk_trigger_type !== 'forceChunk' && joined.length < params.chunk_trigger_min_size) {
    const firstMetadata = normalizeChunkMetadata(preparedBlocks[0]?.metadata ?? {});
    return [
      {
        chunk_index: 0,
        text: joined,
        content_hash: hashChunkText(joined),
        metadata: firstMetadata,
      },
    ];
  }

  if (effective.chunkSplitMode === 'char' && params.chunk_splitter.trim()) {
    return chunkBySeparator(
      preparedBlocks,
      params.chunk_splitter.trim(),
      effective.chunkSize,
      effective.chunkOverlap,
    );
  }

  if (effective.chunkSplitMode === 'sentence') {
    return chunkBySeparator(
      preparedBlocks,
      SENTENCE_BOUNDARY_PATTERN,
      effective.chunkSize,
      effective.chunkOverlap,
    );
  }

  if (effective.chunkSplitMode === 'heading') {
    const sections: ParsedTextBlock[] = [];
    for (const block of preparedBlocks) {
      const metadata = normalizeChunkMetadata(block.metadata);
      const lines = block.text.split('\n');
      let currentLines: string[] = [];
      let currentHeading = metadata.heading;
      const flush = () => {
        const text = currentLines.join('\n').trim();
        if (text) {
          sections.push({
            text,
            metadata: normalizeChunkMetadata({
              ...metadata,
              ...(currentHeading ? { heading: currentHeading } : {}),
            }),
          });
        }
        currentLines = [];
      };
      for (const line of lines) {
        const headingMatch = MARKDOWN_HEADING_PATTERN.exec(line.trim());
        if (headingMatch) {
          flush();
          const heading = headingMatch[2]?.trim();
          if (heading) currentHeading = heading;
        }
        currentLines.push(line);
      }
      flush();
    }
    return chunkDocument(
      { blocks: sections },
      { chunk_size: effective.chunkSize, chunk_overlap: effective.chunkOverlap },
    );
  }

  if (effective.chunkSplitMode === 'size') {
    const chunks: DocumentChunk[] = [];
    for (const block of preparedBlocks) {
      const sliced = sliceBlockBySize(
        block.text,
        normalizeChunkMetadata(block.metadata),
        effective.chunkSize,
        effective.chunkOverlap,
        chunks.length,
      );
      chunks.push(...sliced);
    }
    return chunks;
  }

  return chunkDocument(
    { blocks: preparedBlocks },
    { chunk_size: effective.chunkSize, chunk_overlap: effective.chunkOverlap },
  );
}

/** F03: 参考实现 prepends `# {collection name}` to the text sent for embedding. */
export function buildChunkIndexText(
  text: string,
  documentName: string,
  indexPrefixTitle: boolean,
): string {
  if (!indexPrefixTitle) return text;
  const title = documentName.trim();
  return title ? `# ${title}\n${text}` : text;
}
