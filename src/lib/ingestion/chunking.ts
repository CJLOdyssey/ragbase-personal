import { createHash } from 'node:crypto';
import { AppError } from '@/lib/errors/app_error';
import type { DocumentFormat } from './file_validation';
import { cleanExtractedText } from './text_cleaning';

export type ParsableDocumentFormat = Exclude<DocumentFormat, 'png' | 'jpg' | 'webp' | 'gif'>;

export const PARSABLE_DOCUMENT_FORMATS: readonly ParsableDocumentFormat[] = [
  'pdf',
  'docx',
  'pptx',
  'xlsx',
  'md',
  'txt',
  'csv',
  'json',
  'html',
];

export const DEFAULT_CHUNK_SIZE = 1000;
export const DEFAULT_CHUNK_OVERLAP = 64;
export const MIN_CHUNK_SIZE = 200;
export const MAX_CHUNK_SIZE = 4000;
export const MIN_CHUNK_OVERLAP = 0;
export const MAX_CHUNK_OVERLAP = 400;

/** Source location attached to parsed blocks and chunks for citation links. */
export interface ChunkMetadata {
  page?: number;
  slide?: number;
  sheet?: string;
  heading?: string;
}

export interface ParsedTextBlock {
  text: string;
  metadata: ChunkMetadata;
}

export interface ParsedDocument {
  format: ParsableDocumentFormat;
  blocks: ParsedTextBlock[];
  cleanedText: string;
}

export interface DocumentChunk {
  chunk_index: number;
  text: string;
  content_hash: string;
  metadata: ChunkMetadata;
}

export interface ChunkOptions {
  chunk_size?: number;
  chunk_overlap?: number;
}

export interface ResolvedChunkOptions {
  chunkSize: number;
  chunkOverlap: number;
}

function invalidOption(field: string, message: string): AppError {
  return new AppError({
    code: 'VALIDATION_FAILED',
    message,
    status: 400,
    details: { issues: [{ field, message }] },
  });
}

/** Validates chunk options against the product ranges and default values. */
export function resolveChunkOptions(options: ChunkOptions = {}): ResolvedChunkOptions {
  const chunkSize = options.chunk_size ?? DEFAULT_CHUNK_SIZE;
  const chunkOverlap = options.chunk_overlap ?? DEFAULT_CHUNK_OVERLAP;
  if (!Number.isInteger(chunkSize) || chunkSize < MIN_CHUNK_SIZE || chunkSize > MAX_CHUNK_SIZE) {
    throw invalidOption('chunk_size', '分块大小必须为 200–4000 的整数');
  }
  if (
    !Number.isInteger(chunkOverlap) ||
    chunkOverlap < MIN_CHUNK_OVERLAP ||
    chunkOverlap > MAX_CHUNK_OVERLAP
  ) {
    throw invalidOption('chunk_overlap', '分块重叠必须为 0–400 的整数');
  }
  if (chunkOverlap >= chunkSize) {
    throw invalidOption('chunk_overlap', '分块重叠必须小于分块大小');
  }
  return { chunkSize, chunkOverlap };
}

export function normalizeChunkMetadata(metadata: ChunkMetadata): ChunkMetadata {
  const normalized: ChunkMetadata = {};
  if (typeof metadata.page === 'number' && Number.isInteger(metadata.page) && metadata.page > 0) {
    normalized.page = metadata.page;
  }
  if (
    typeof metadata.slide === 'number' &&
    Number.isInteger(metadata.slide) &&
    metadata.slide > 0
  ) {
    normalized.slide = metadata.slide;
  }
  if (typeof metadata.sheet === 'string' && metadata.sheet.trim()) {
    normalized.sheet = metadata.sheet.trim();
  }
  if (typeof metadata.heading === 'string' && metadata.heading.trim()) {
    normalized.heading = metadata.heading.trim();
  }
  return normalized;
}

/** Computes the SHA-256 fingerprint stored in chunks.content_hash. */
export function hashChunkText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function adjustEndForSurrogate(text: string, end: number): number {
  if (end > 0 && end < text.length) {
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) {
      return end + 1;
    }
  }
  return end;
}

function adjustStartForSurrogate(text: string, start: number): number {
  if (start > 0 && start < text.length) {
    const code = text.charCodeAt(start);
    if (code >= 0xdc00 && code <= 0xdfff) {
      return start - 1;
    }
  }
  return start;
}

function tailForOverlap(text: string, maxLength: number): string {
  if (maxLength <= 0 || text.length === 0) {
    return '';
  }
  if (text.length <= maxLength) {
    return text;
  }
  const start = adjustStartForSurrogate(text, text.length - maxLength);
  return text.slice(start);
}

/**
 * Splits parsed blocks into stable, citation-ready chunks.
 *
 * Blocks are never merged across source metadata boundaries (page/slide/sheet
 * sections). Inside one block paragraphs are packed first; paragraphs longer
 * than chunk_size are sliced into overlapping character windows. Every adjacent
 * window overlaps by at most chunk_overlap characters (fewer only when a
 * paragraph cannot fit the requested prefix), and chunk_index starts at 0 in
 * document order.
 */
export function chunkDocument(
  document: Pick<ParsedDocument, 'blocks'>,
  options: ChunkOptions = {},
): DocumentChunk[] {
  const { chunkSize, chunkOverlap } = resolveChunkOptions(options);
  const chunks: DocumentChunk[] = [];

  const emit = (rawText: string, metadata: ChunkMetadata): string => {
    const text = rawText.trim();
    if (!text) {
      return '';
    }
    const stored =
      text.length > chunkSize ? text.slice(0, adjustEndForSurrogate(text, chunkSize)).trim() : text;
    chunks.push({
      chunk_index: chunks.length,
      text: stored,
      content_hash: hashChunkText(stored),
      metadata: { ...metadata },
    });
    return stored;
  };

  for (const block of document.blocks) {
    const cleanedBlock = cleanExtractedText(block.text);
    if (!cleanedBlock) {
      continue;
    }
    const metadata = normalizeChunkMetadata(block.metadata);
    const paragraphs = cleanedBlock
      .split(/\n{2,}/)
      .map((paragraph) => paragraph.trim())
      .filter((paragraph) => paragraph.length > 0);

    let current = '';
    let overlapSeed = '';

    const flushCurrent = () => {
      if (!current.trim()) {
        current = '';
        return;
      }
      const emitted = emit(current, metadata);
      overlapSeed = tailForOverlap(emitted, chunkOverlap);
      current = '';
    };

    const startParagraph = (paragraph: string) => {
      if (overlapSeed && chunkOverlap > 0) {
        const maxPrefixLength = chunkSize - paragraph.length - 2;
        if (maxPrefixLength >= 1) {
          const prefixTail = tailForOverlap(overlapSeed, Math.min(chunkOverlap, maxPrefixLength));
          if (prefixTail.length <= maxPrefixLength) {
            current = `${prefixTail}\n\n${paragraph}`;
            overlapSeed = '';
            return;
          }
        }
      }
      overlapSeed = '';
      current = paragraph;
    };

    for (const paragraph of paragraphs) {
      if (paragraph.length > chunkSize) {
        flushCurrent();
        let start = 0;
        let lastEmitted = '';
        while (start < paragraph.length) {
          let end = Math.min(start + chunkSize, paragraph.length);
          end = adjustEndForSurrogate(paragraph, end);
          const emitted = emit(paragraph.slice(start, end), metadata);
          if (emitted) {
            lastEmitted = emitted;
          }
          if (end >= paragraph.length) {
            break;
          }
          let nextStart = end - chunkOverlap;
          nextStart = adjustStartForSurrogate(paragraph, nextStart);
          if (nextStart <= start) {
            nextStart = end;
          }
          start = nextStart;
        }
        overlapSeed = tailForOverlap(lastEmitted, chunkOverlap);
        continue;
      }

      if (!current) {
        startParagraph(paragraph);
        continue;
      }
      if (current.length + 2 + paragraph.length <= chunkSize) {
        current = `${current}\n\n${paragraph}`;
        continue;
      }
      flushCurrent();
      startParagraph(paragraph);
    }

    flushCurrent();
  }

  return chunks;
}
