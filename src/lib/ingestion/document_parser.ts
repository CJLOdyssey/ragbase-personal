import mammoth from 'mammoth';
import { OfficeParser } from 'officeparser';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { AppError } from '@/lib/errors/app_error';
import {
  PARSABLE_DOCUMENT_FORMATS,
  normalizeChunkMetadata,
  type ChunkMetadata,
  type ParsedDocument,
  type ParsableDocumentFormat,
  type ParsedTextBlock,
} from './chunking';
import type { DocumentFormat } from './file_validation';
import { extractHtmlBlocks, selectHtmlScope } from './html_extraction';
import { extractMarkdownBlocks } from './markdown_extraction';
import {
  cleanExtractedText,
  collapseInlineWhitespace,
  stripRepeatedPageMargins,
} from './text_cleaning';

type ParseFailureReason =
  | 'unsupported_format'
  | 'invalid_encoding'
  | 'empty_content'
  | 'no_extractable_text'
  | 'corrupt_file'
  | 'encrypted_file'
  | 'selector_not_matched'
  | 'parse_failed';

interface ParseInput {
  format: DocumentFormat;
  buffer: Buffer | Uint8Array;
  /** 仅 html 生效：抓取后先按该 CSS 选择器裁剪正文范围（F26）。 */
  htmlSelector?: string;
  /** 仅 pdf 生效：增强解析（断词修复与段落行合并，对应 参考实现 customPdfParse）。 */
  enhancedPdf?: boolean;
}

interface OfficeNode {
  type: string;
  text?: string;
  children?: OfficeNode[];
  metadata?: {
    slideNumber?: number;
    sheetName?: string;
  };
}

function parseFailure(
  format: string,
  reason: ParseFailureReason,
  message: string,
  cause?: unknown,
): AppError {
  return new AppError({
    code: 'IMPORT_FAILED',
    message,
    status: 422,
    details: { format, reason },
    cause,
  });
}

function isParsableFormat(format: DocumentFormat): format is ParsableDocumentFormat {
  return (PARSABLE_DOCUMENT_FORMATS as readonly string[]).includes(format);
}

function decodeUtf8Text(format: DocumentFormat, bytes: Buffer | Uint8Array): string {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch (error) {
    throw parseFailure(format, 'invalid_encoding', '文档不是有效的 UTF-8 文本', error);
  }
  if (text.includes('\u0000')) {
    throw parseFailure(format, 'invalid_encoding', '文档包含无法解析的二进制内容');
  }
  return text.replace(/^\ufeff/u, '');
}

function extractCsvBlocks(format: DocumentFormat, text: string): ParsedTextBlock[] {
  const normalized = text.replace(/\r\n?/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  const pushRow = () => {
    row.push(field);
    field = '';
    const cells = row
      .map((cell) => collapseInlineWhitespace(cell))
      .filter((cell) => cell.length > 0);
    if (cells.length > 0) {
      rows.push(cells);
    }
    row = [];
  };

  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index] ?? '';
    if (inQuotes) {
      if (char === '"') {
        if (normalized[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === '"' && field.length === 0) {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      pushRow();
    } else {
      field += char;
    }
  }
  if (inQuotes) {
    throw parseFailure(format, 'corrupt_file', 'CSV 引号未闭合，无法解析');
  }
  if (field.length > 0 || row.length > 0) {
    pushRow();
  }
  if (rows.length === 0) {
    return [];
  }
  const tableHeader = rows[0] as string[];
  const maxColumns = rows.reduce((max, cells) => Math.max(max, cells.length), 0);
  if (rows.length >= 2 && maxColumns >= 2) {
    return [
      {
        text: rows.map((cells) => cells.join(' | ')).join('\n'),
        metadata: { region: 'table', table_header: tableHeader },
      },
    ];
  }
  return [
    {
      text: rows.map((cells) => cells.join(' | ')).join('\n\n'),
      metadata: {},
    },
  ];
}

function formatJsonScalar(value: unknown): string {
  if (typeof value === 'string') {
    return value.length > 0 ? collapseInlineWhitespace(value) : '""';
  }
  if (value === null) {
    return 'null';
  }
  return String(value);
}

function flattenJsonValue(
  format: DocumentFormat,
  value: unknown,
  path: string,
  lines: string[],
  depth: number,
): void {
  if (depth > 64) {
    throw parseFailure(format, 'corrupt_file', 'JSON 嵌套层级过深，无法解析');
  }
  if (value === null || typeof value !== 'object') {
    const rendered = formatJsonScalar(value);
    lines.push(path ? `${path}: ${rendered}` : rendered);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => {
      flattenJsonValue(format, entry, `${path}[${index}]`, lines, depth + 1);
    });
    return;
  }
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const nextPath = path ? `${path}.${key}` : key;
    flattenJsonValue(format, entry, nextPath, lines, depth + 1);
  }
}

function extractJsonBlocks(format: DocumentFormat, text: string): ParsedTextBlock[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (error) {
    throw parseFailure(format, 'corrupt_file', 'JSON 格式无效，无法解析', error);
  }
  const lines: string[] = [];
  flattenJsonValue(format, parsed, '', lines, 0);
  if (lines.length === 0) {
    return [];
  }
  return [{ text: lines.join('\n'), metadata: {} }];
}

interface PdfTextItem {
  str?: string;
  transform?: number[];
  width?: number;
}

/** Enhanced PDF line repair: de-hyphenation and paragraph re-flow (参考实现 customPdfParse). */
export function enhancePdfLines(lines: string[]): string[] {
  const merged: string[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const previous = merged[merged.length - 1];
    if (previous !== undefined) {
      // Join words broken with a trailing hyphen, e.g. "informa-" + "tion".
      if (/[A-Za-z]-$/u.test(previous) && /^[a-z]/u.test(line)) {
        merged[merged.length - 1] = previous.slice(0, -1) + line;
        continue;
      }
      // Re-flow wrapped paragraph lines that do not start a new sentence/bullet.
      const prevEndsSentence = /[。！？.!?:：；;）)】\]]$/u.test(previous);
      const nextStartsNew =
        /^([-*•●▪#]|\d+[.、)]|[一二三四五六七八九十]+[、.]|第[一二三四五六七八九十]+)/u.test(line);
      if (!prevEndsSentence && !nextStartsNew) {
        const separator =
          /[\u4e00-\u9fff]$/u.test(previous) && /^[\u4e00-\u9fff]/u.test(line) ? '' : ' ';
        merged[merged.length - 1] = previous + separator + line;
        continue;
      }
    }
    merged.push(line);
  }
  return merged;
}

async function extractPdfBlocks(
  bytes: Buffer | Uint8Array,
  enhanced = false,
): Promise<ParsedTextBlock[]> {
  const loadingTask = getDocument({
    data: Uint8Array.from(bytes),
    useWorkerFetch: false,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: 0,
  });
  try {
    const document = await loadingTask.promise;
    const pageTexts: string[] = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const items = content.items as unknown as PdfTextItem[];
      const rows = new Map<number, { x: number; endX: number; str: string }[]>();
      for (const item of items) {
        const str = item.str ?? '';
        const transform = item.transform;
        if (!str || !transform || transform.length < 6) {
          continue;
        }
        const x = transform[4] ?? 0;
        const y = transform[5] ?? 0;
        const key = Math.round(y / 2) * 2;
        const row = rows.get(key) ?? [];
        row.push({ x, endX: x + (item.width ?? 0), str });
        rows.set(key, row);
      }
      const yKeys = [...rows.keys()].sort((left, right) => right - left);
      const lines: string[] = [];
      for (const y of yKeys) {
        const row = rows.get(y) ?? [];
        row.sort((left, right) => left.x - right.x);
        let line = '';
        let previousEnd = 0;
        for (const part of row) {
          if (line && part.x - previousEnd > 2 && !/\s$/u.test(line) && !/^\s/u.test(part.str)) {
            line += ' ';
          }
          line += part.str;
          previousEnd = part.endX;
        }
        const trimmed = line.trim();
        if (trimmed) {
          lines.push(trimmed);
        }
      }
      pageTexts.push((enhanced ? enhancePdfLines(lines) : lines).join('\n'));
      page.cleanup();
    }
    const stripped = stripRepeatedPageMargins(pageTexts);
    const blocks: ParsedTextBlock[] = [];
    stripped.forEach((pageText, index) => {
      if (pageText.trim()) {
        blocks.push({ text: pageText, metadata: { page: index + 1 } });
      }
    });
    return blocks;
  } finally {
    await loadingTask.destroy();
  }
}

async function extractDocxBlocks(bytes: Buffer | Uint8Array): Promise<ParsedTextBlock[]> {
  const result = await mammoth.convertToHtml({
    buffer: Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes),
  });
  return extractHtmlBlocks(result.value);
}

function collectOfficeLines(node: OfficeNode, lines: string[]): void {
  if (
    node.type === 'paragraph' ||
    node.type === 'heading' ||
    node.type === 'list' ||
    node.type === 'code'
  ) {
    const text = node.text?.trim();
    if (text) {
      lines.push(node.type === 'list' ? `- ${text}` : text);
    }
    return;
  }
  if (node.type === 'table') {
    const tableLines: string[] = [];
    for (const row of node.children ?? []) {
      const cells = (row.children ?? [])
        .map((cell) => collapseInlineWhitespace(cell.text ?? ''))
        .filter((cell) => cell.length > 0);
      if (cells.length > 0) {
        tableLines.push(cells.join(' | '));
      }
    }
    if (tableLines.length > 0) {
      lines.push(tableLines.join('\n'));
    }
    return;
  }
  for (const child of node.children ?? []) {
    collectOfficeLines(child, lines);
  }
}

function extractPptxBlocks(ast: { content?: OfficeNode[] }): ParsedTextBlock[] {
  const blocks: ParsedTextBlock[] = [];
  const content = ast.content ?? [];
  content.forEach((node, index) => {
    const slideNumber =
      typeof node.metadata?.slideNumber === 'number' ? node.metadata.slideNumber : index + 1;
    if (node.type === 'slide') {
      const lines: string[] = [];
      collectOfficeLines(node, lines);
      blocks.push({
        text: lines.join('\n\n'),
        metadata: { slide: slideNumber },
      });
      return;
    }
    const lines: string[] = [];
    collectOfficeLines(node, lines);
    if (lines.length > 0) {
      blocks.push({ text: lines.join('\n\n'), metadata: { slide: slideNumber } });
    }
  });
  return blocks;
}

function extractXlsxBlocks(ast: { content?: OfficeNode[] }): ParsedTextBlock[] {
  const blocks: ParsedTextBlock[] = [];
  const content = ast.content ?? [];
  content.forEach((node, index) => {
    const sheetName =
      typeof node.metadata?.sheetName === 'string' && node.metadata.sheetName.trim()
        ? node.metadata.sheetName
        : `Sheet ${index + 1}`;
    if (node.type !== 'sheet') {
      return;
    }
    const rows: string[] = [];
    for (const row of node.children ?? []) {
      if (row.type !== 'row') {
        continue;
      }
      const cells = (row.children ?? [])
        .map((cell) => collapseInlineWhitespace(cell.text ?? ''))
        .filter((cell) => cell.length > 0);
      if (cells.length > 0) {
        rows.push(cells.join(' | '));
      }
    }
    if (rows.length >= 2) {
      const cellRows = rows.map((row) => row.split(' | '));
      const widest = cellRows.reduce((max, cells) => Math.max(max, cells.length), 0);
      if (widest >= 2) {
        blocks.push({
          text: rows.join('\n'),
          metadata: { sheet: sheetName, region: 'table', table_header: cellRows[0] as string[] },
        });
        return;
      }
    }
    blocks.push({
      text: rows.join('\n\n'),
      metadata: { sheet: sheetName },
    });
  });
  return blocks;
}

async function extractOfficeBlocks(
  format: 'pptx' | 'xlsx',
  bytes: Buffer | Uint8Array,
): Promise<ParsedTextBlock[]> {
  const ast = await OfficeParser.parseOffice(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes), {
    ocr: false,
    extractAttachments: false,
    ignoreComments: true,
    ignoreNotes: true,
    ignoreHeadersAndFooters: true,
    ignoreSlideMasters: true,
    allowRemoteAssets: false,
  });
  const structuralAst = ast as unknown as { content?: OfficeNode[] };
  return format === 'pptx' ? extractPptxBlocks(structuralAst) : extractXlsxBlocks(structuralAst);
}

function sameMetadata(left: ChunkMetadata, right: ChunkMetadata): boolean {
  if (
    left.page !== right.page ||
    left.slide !== right.slide ||
    left.sheet !== right.sheet ||
    left.heading !== right.heading ||
    left.region !== right.region ||
    left.table_row_start !== right.table_row_start ||
    left.table_row_end !== right.table_row_end
  ) {
    return false;
  }
  const leftHeader = left.table_header ?? [];
  const rightHeader = right.table_header ?? [];
  return (
    leftHeader.length === rightHeader.length &&
    leftHeader.every((cell, index) => cell === rightHeader[index])
  );
}

function finalizeBlocks(format: DocumentFormat, blocks: ParsedTextBlock[]): ParsedTextBlock[] {
  const cleaned: ParsedTextBlock[] = [];
  for (const block of blocks) {
    const text = cleanExtractedText(block.text);
    if (!text) {
      continue;
    }
    const metadata = normalizeChunkMetadata(block.metadata);
    const previous = cleaned[cleaned.length - 1];
    const structural = Boolean(metadata.region) || Boolean(previous?.metadata.region);
    if (previous && !structural && sameMetadata(previous.metadata, metadata)) {
      previous.text = `${previous.text}\n\n${text}`;
    } else {
      cleaned.push({ text, metadata });
    }
  }
  if (cleaned.length === 0) {
    if (format === 'pdf') {
      throw parseFailure(
        format,
        'no_extractable_text',
        '文档没有可提取的文本（扫描版 PDF 暂不支持 OCR）',
      );
    }
    throw parseFailure(format, 'empty_content', '文档为空或没有可提取的文本');
  }
  return cleaned;
}

function mapParserError(format: DocumentFormat, error: unknown): AppError {
  if (error instanceof AppError) {
    return error;
  }
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (name === 'PasswordException' || /password|encrypted|encryption/u.test(message)) {
    return parseFailure(format, 'encrypted_file', '文档已加密，无法解析，请移除密码后重试', error);
  }
  if (
    name === 'InvalidPDFException' ||
    /invalid pdf|corrupt|malformed|end of data|central directory|invalid zip|unexpected end|supports .*files only|zip files/u.test(
      message,
    )
  ) {
    return parseFailure(format, 'corrupt_file', '文档已损坏或格式异常，无法解析', error);
  }
  return parseFailure(format, 'parse_failed', '文档解析失败，无法提取文本', error);
}

/**
 * Parses a stored source file into cleaned, metadata-preserving text blocks.
 *
 * Supported formats are the text/web formats (txt/md/csv/json/html), PDF,
 * DOCX (mammoth), and PPTX/XLSX (officeparser). Images are archive-only and
 * are rejected as unsupported for parsing. Failures are surfaced as
 * AppError IMPORT_FAILED with a stable reason in details so callers never
 * receive partial or fabricated text.
 */
export async function parseDocument(input: ParseInput): Promise<ParsedDocument> {
  const { format, buffer } = input;
  if (!isParsableFormat(format)) {
    throw parseFailure(format, 'unsupported_format', '该格式仅存档，不参与文本解析');
  }
  if (buffer.length === 0) {
    throw parseFailure(format, 'empty_content', '文档为空');
  }

  try {
    let blocks: ParsedTextBlock[];
    if (format === 'txt') {
      blocks = [{ text: decodeUtf8Text(format, buffer), metadata: {} }];
    } else if (format === 'md') {
      blocks = extractMarkdownBlocks(decodeUtf8Text(format, buffer));
    } else if (format === 'csv') {
      blocks = extractCsvBlocks(format, decodeUtf8Text(format, buffer));
    } else if (format === 'json') {
      blocks = extractJsonBlocks(format, decodeUtf8Text(format, buffer));
    } else if (format === 'html') {
      const htmlText = decodeUtf8Text(format, buffer);
      const selector = input.htmlSelector?.trim();
      if (selector) {
        const scope = selectHtmlScope(htmlText, selector);
        if (!scope) {
          throw parseFailure(
            format,
            'selector_not_matched',
            `内容选择器“${selector}”在该页面未匹配到元素`,
          );
        }
        blocks = extractHtmlBlocks(htmlText.slice(scope.start, scope.end));
      } else {
        blocks = extractHtmlBlocks(htmlText);
      }
    } else if (format === 'pdf') {
      blocks = await extractPdfBlocks(buffer, input.enhancedPdf === true);
    } else if (format === 'docx') {
      blocks = await extractDocxBlocks(buffer);
    } else {
      blocks = await extractOfficeBlocks(format, buffer);
    }

    const finalized = finalizeBlocks(format, blocks);
    return {
      format,
      blocks: finalized,
      cleanedText: finalized.map((block) => block.text).join('\n\n'),
    };
  } catch (error) {
    throw mapParserError(format, error);
  }
}
