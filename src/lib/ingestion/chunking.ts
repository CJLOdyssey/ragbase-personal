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

/** Layout region of a chunk: table, code block or formula are self-describing. */
export type ChunkRegion = 'text' | 'table' | 'code' | 'formula';

const CHUNK_REGIONS: readonly ChunkRegion[] = ['text', 'table', 'code', 'formula'];
const MAX_TABLE_HEADER_COLUMNS = 64;
/** A short paragraph that points at the following table ("如下表"/"见下表") belongs with that table. */
const TABLE_LEAD_IN_PATTERN = /(?:如下表|见下表|下表)/u;
const MAX_TABLE_LEAD_IN_CHARS = 300;

/** Source location attached to parsed blocks and chunks for citation links. */
export interface ChunkMetadata {
  page?: number;
  slide?: number;
  sheet?: string;
  heading?: string;
  /** Layout region; omitted for regular prose chunks. */
  region?: ChunkRegion;
  /** Table header cell names, kept on every chunk cut from that table. */
  table_header?: string[];
  /** 1-based index (header excluded) of the first data row in this chunk. */
  table_row_start?: number;
  /** 1-based index (header excluded, inclusive) of the last data row in this chunk. */
  table_row_end?: number;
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
  if (
    typeof metadata.region === 'string' &&
    CHUNK_REGIONS.includes(metadata.region as ChunkRegion) &&
    metadata.region !== 'text'
  ) {
    normalized.region = metadata.region as ChunkRegion;
  }
  if (Array.isArray(metadata.table_header)) {
    const header = metadata.table_header
      .filter((cell): cell is string => typeof cell === 'string')
      .map((cell) => cell.trim())
      .filter((cell) => cell.length > 0)
      .slice(0, MAX_TABLE_HEADER_COLUMNS);
    if (header.length > 0) {
      normalized.table_header = header;
    }
  }
  const rowStart = metadata.table_row_start;
  const rowEnd = metadata.table_row_end;
  if (typeof rowStart === 'number' && Number.isInteger(rowStart) && rowStart > 0) {
    normalized.table_row_start = rowStart;
    normalized.table_row_end =
      typeof rowEnd === 'number' && Number.isInteger(rowEnd) && rowEnd >= rowStart
        ? rowEnd
        : rowStart;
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

  const pushChunk = (rawText: string, metadata: ChunkMetadata): string => {
    const text = rawText.trim();
    if (!text) {
      return '';
    }
    chunks.push({
      chunk_index: chunks.length,
      text,
      content_hash: hashChunkText(text),
      metadata: { ...metadata },
    });
    return text;
  };

  const emit = (rawText: string, metadata: ChunkMetadata): string => {
    const text = rawText.trim();
    if (!text) {
      return '';
    }
    const stored =
      text.length > chunkSize ? text.slice(0, adjustEndForSurrogate(text, chunkSize)).trim() : text;
    return pushChunk(stored, metadata);
  };

  /**
   * Table blocks are split by data rows: every chunk repeats the header row so
   * a cited chunk stays self-contained, never cuts a row in the middle, and
   * records header/row metadata for citation back-links. Oversized rows fall
   * back to cell boundaries and finally to character windows.
   */
  const emitTableBlock = (cleanedBlock: string, metadata: ChunkMetadata, introText = '') => {
    const lines = cleanedBlock
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (lines.length === 0) {
      return;
    }
    const splitCells = (line: string): string[] =>
      line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => cell.trim())
        .filter((cell) => cell.length > 0);
    let tableHeader =
      metadata.table_header && metadata.table_header.length > 0 ? metadata.table_header : null;
    let headerLine: string;
    let dataRows: string[];
    if (tableHeader) {
      headerLine = tableHeader.join(' | ');
      const firstRowCells = splitCells(lines[0] ?? '');
      const firstIsHeader =
        firstRowCells.length === tableHeader.length &&
        firstRowCells.every((cell, index) => cell === tableHeader?.[index]);
      dataRows = firstIsHeader ? lines.slice(1) : lines;
    } else {
      headerLine = lines[0] ?? '';
      tableHeader = splitCells(headerLine);
      dataRows = lines.slice(1);
    }
    const baseMetadata: ChunkMetadata = {
      ...metadata,
      region: 'table',
      ...(tableHeader.length > 0 ? { table_header: tableHeader } : {}),
    };
    delete baseMetadata.table_row_start;
    delete baseMetadata.table_row_end;

    const headerBudgetLine =
      headerLine.length > chunkSize
        ? headerLine.slice(0, adjustEndForSurrogate(headerLine, chunkSize)).trim()
        : headerLine;
    let pendingIntro = introText.trim() ? `${introText.trim()}\n` : '';
    const takeIntro = () => {
      const prefix = pendingIntro;
      pendingIntro = '';
      return prefix;
    };
    if (dataRows.length === 0) {
      pushChunk(`${takeIntro()}${headerBudgetLine}`, baseMetadata);
      return;
    }

    const rowMetadata = (rowStart: number, rowEnd: number): ChunkMetadata => ({
      ...baseMetadata,
      table_row_start: rowStart,
      table_row_end: rowEnd,
    });

    let group: Array<{ row: string; index: number }> = [];
    let groupLength = headerBudgetLine.length + pendingIntro.length;
    const flushGroup = () => {
      if (group.length === 0) {
        return;
      }
      const first = group[0] as { row: string; index: number };
      const last = group[group.length - 1] as { row: string; index: number };
      pushChunk(
        `${takeIntro()}${headerBudgetLine}\n${group.map((item) => item.row).join('\n')}`,
        rowMetadata(first.index, last.index),
      );
      group = [];
      groupLength = headerBudgetLine.length;
    };

    const emitOversizedRow = (row: string, rowIndex: number) => {
      const cells = splitCells(row);
      let part: string[] = [];
      let partLength = headerBudgetLine.length;
      const flushPart = () => {
        if (part.length === 0) {
          return;
        }
        pushChunk(
          `${takeIntro()}${headerBudgetLine}\n${part.join(' | ')}`,
          rowMetadata(rowIndex, rowIndex),
        );
        part = [];
        partLength = headerBudgetLine.length;
      };
      for (const cell of cells) {
        const singleBudget = chunkSize - headerBudgetLine.length - 1;
        if (singleBudget <= 0 || cell.length > singleBudget) {
          flushPart();
          const usableBudget = Math.max(1, singleBudget);
          for (let start = 0; start < cell.length; start += usableBudget) {
            const end = adjustEndForSurrogate(cell, Math.min(cell.length, start + usableBudget));
            pushChunk(
              `${takeIntro()}${headerBudgetLine}\n${cell.slice(start, end).trim()}`,
              rowMetadata(rowIndex, rowIndex),
            );
            if (end >= cell.length) {
              break;
            }
          }
          continue;
        }
        const nextLength =
          part.length === 0 ? partLength + 1 + cell.length : partLength + 3 + cell.length;
        if (part.length > 0 && nextLength > chunkSize) {
          flushPart();
        }
        part.push(cell);
        partLength =
          part.length === 1
            ? headerBudgetLine.length + 1 + cell.length
            : partLength + 3 + cell.length;
      }
      flushPart();
    };

    dataRows.forEach((row, position) => {
      const rowIndex = position + 1;
      if (headerBudgetLine.length + 1 + row.length > chunkSize) {
        flushGroup();
        emitOversizedRow(row, rowIndex);
        return;
      }
      const added = 1 + row.length;
      if (group.length > 0 && groupLength + added > chunkSize) {
        flushGroup();
      }
      group.push({ row, index: rowIndex });
      groupLength += added;
    });
    flushGroup();
  };

  const sameSection = (left: ChunkMetadata, right: ChunkMetadata): boolean =>
    left.page === right.page &&
    left.slide === right.slide &&
    left.sheet === right.sheet &&
    left.heading === right.heading;

  let pendingTableIntro = '';
  for (let blockIndex = 0; blockIndex < document.blocks.length; blockIndex += 1) {
    const block = document.blocks[blockIndex] as ParsedTextBlock;
    const cleanedBlock = cleanExtractedText(block.text);
    if (!cleanedBlock) {
      continue;
    }
    const metadata = normalizeChunkMetadata(block.metadata);
    if (metadata.region === 'table') {
      emitTableBlock(cleanedBlock, metadata, pendingTableIntro);
      pendingTableIntro = '';
      continue;
    }
    const nextBlock = document.blocks[blockIndex + 1];
    if (nextBlock) {
      const nextCleaned = cleanExtractedText(nextBlock.text);
      const nextMetadata = normalizeChunkMetadata(nextBlock.metadata);
      if (
        nextCleaned &&
        nextMetadata.region === 'table' &&
        metadata.region !== 'code' &&
        metadata.region !== 'formula' &&
        cleanedBlock.length <= MAX_TABLE_LEAD_IN_CHARS &&
        TABLE_LEAD_IN_PATTERN.test(cleanedBlock) &&
        sameSection(metadata, nextMetadata)
      ) {
        pendingTableIntro = cleanedBlock;
        continue;
      }
    }
    pendingTableIntro = '';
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
