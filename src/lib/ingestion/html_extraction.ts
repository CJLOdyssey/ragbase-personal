import type { ChunkMetadata, ParsedTextBlock } from './chunking';
import { collapseInlineWhitespace } from './text_cleaning';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  middot: '·',
  bull: '•',
  laquo: '«',
  raquo: '»',
  times: '×',
  divide: '÷',
  deg: '°',
  euro: '€',
  pound: '£',
  yen: '¥',
};

const SKIP_CONTENT_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'iframe',
  'object',
  'embed',
  'svg',
  'canvas',
  'head',
]);

const HEADING_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'section',
  'article',
  'main',
  'header',
  'footer',
  'aside',
  'nav',
  'blockquote',
  'pre',
  'hr',
  'br',
  'dt',
  'dd',
  'figcaption',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'ul',
  'ol',
]);

/** Decodes common named and numeric HTML entities without executing markup. */
export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/giu, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (lower.startsWith('#x')) {
      const codePoint = Number.parseInt(lower.slice(2), 16);
      return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : '\ufffd';
    }
    if (lower.startsWith('#')) {
      const codePoint = Number.parseInt(lower.slice(1), 10);
      return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
        ? String.fromCodePoint(codePoint)
        : '\ufffd';
    }
    return NAMED_ENTITIES[lower] ?? match;
  });
}

function findTagEnd(html: string, start: number): number {
  let quote: '"' | "'" | null = null;
  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (quote) {
      if (char === quote) {
        quote = null;
      }
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '>') {
      return index;
    }
  }
  return -1;
}

function findSkipTagEnd(
  html: string,
  tagName: string,
  from: number,
): { contentEnd: number; afterTag: number } {
  const pattern = new RegExp(`</${tagName}\\s*>`, 'i');
  const rest = html.slice(from);
  const match = pattern.exec(rest);
  if (!match) {
    return { contentEnd: html.length, afterTag: html.length };
  }
  const contentEnd = from + match.index;
  return { contentEnd, afterTag: contentEnd + match[0].length };
}

/**
 * Extracts visible text blocks from HTML using a controlled tokenizer.
 *
 * The extractor never executes scripts, never fetches external resources and
 * discards content inside script/style/noscript/template/iframe/object/embed/
 * svg/canvas/head elements. Heading context is carried in block metadata so
 * chunks can point back to the nearest section title.
 */
export function extractHtmlBlocks(html: string): ParsedTextBlock[] {
  const blocks: ParsedTextBlock[] = [];
  const withMetadata = (text: string, metadata: ChunkMetadata): ParsedTextBlock => ({
    text,
    metadata,
  });

  let index = 0;
  let currentHeading: string | undefined;
  let headingTag: string | null = null;
  let headingText = '';
  let blockText = '';
  let inCell = false;
  let cellText = '';
  let rowCells: string[] = [];

  const emitBlock = (rawText: string, metadata: ChunkMetadata = {}) => {
    const text = rawText.trim();
    if (!text) {
      return;
    }
    blocks.push(
      withMetadata(text, {
        ...metadata,
        ...(currentHeading ? { heading: currentHeading } : {}),
      }),
    );
  };

  const flushBlock = () => {
    if (inCell || headingTag) {
      return;
    }
    emitBlock(blockText);
    blockText = '';
  };

  const appendText = (raw: string) => {
    const decoded = decodeHtmlEntities(raw);
    if (inCell) {
      cellText += decoded;
    } else if (headingTag) {
      headingText += decoded;
    } else {
      blockText += decoded;
    }
  };

  while (index < html.length) {
    const nextTag = html.indexOf('<', index);
    if (nextTag === -1) {
      appendText(html.slice(index));
      break;
    }
    if (nextTag > index) {
      appendText(html.slice(index, nextTag));
    }

    if (html.startsWith('<!--', nextTag)) {
      const commentEnd = html.indexOf('-->', nextTag + 4);
      index = commentEnd === -1 ? html.length : commentEnd + 3;
      continue;
    }
    if (html.startsWith('<!', nextTag) || html.startsWith('<?', nextTag)) {
      const declarationEnd = html.indexOf('>', nextTag + 2);
      index = declarationEnd === -1 ? html.length : declarationEnd + 1;
      continue;
    }

    const tagEnd = findTagEnd(html, nextTag + 1);
    if (tagEnd === -1) {
      appendText(html.slice(nextTag));
      break;
    }
    const rawTag = html.slice(nextTag + 1, tagEnd).trim();
    const closing = rawTag.startsWith('/');
    const nameMatch = /^\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)/u.exec(rawTag);
    const tagName = nameMatch?.[1]?.toLowerCase() ?? '';
    index = tagEnd + 1;

    if (!tagName) {
      continue;
    }
    if (!closing && SKIP_CONTENT_TAGS.has(tagName)) {
      const selfClosing = /\/\s*$/.test(rawTag);
      if (!selfClosing) {
        const skipped = findSkipTagEnd(html, tagName, index);
        index = skipped.afterTag;
      }
      continue;
    }

    if (HEADING_TAGS.has(tagName)) {
      if (closing) {
        if (headingTag === tagName) {
          const text = collapseInlineWhitespace(decodeHtmlEntities(headingText));
          headingText = '';
          headingTag = null;
          if (text) {
            currentHeading = text;
            blocks.push(withMetadata(text, { heading: text }));
          }
        }
      } else {
        flushBlock();
        headingTag = tagName;
        headingText = '';
      }
      continue;
    }

    if (tagName === 'td' || tagName === 'th') {
      if (closing) {
        rowCells.push(collapseInlineWhitespace(cellText));
        cellText = '';
        inCell = false;
      } else {
        inCell = true;
        cellText = '';
      }
      continue;
    }

    if (tagName === 'tr') {
      if (closing) {
        const rowText = rowCells.filter((cell) => cell.length > 0).join(' | ');
        if (rowText) {
          emitBlock(rowText);
        }
        rowCells = [];
      }
      continue;
    }

    if (tagName === 'br') {
      if (inCell) {
        cellText += ' ';
      } else if (headingTag) {
        headingText += ' ';
      } else {
        blockText += '\n';
      }
      continue;
    }

    if (tagName === 'li') {
      if (closing) {
        emitBlock(blockText);
        blockText = '';
      } else {
        flushBlock();
        blockText = '- ';
      }
      continue;
    }

    if (BLOCK_TAGS.has(tagName)) {
      if (closing) {
        flushBlock();
      } else if (!inCell) {
        flushBlock();
      } else if (cellText && !/\s$/u.test(cellText)) {
        cellText += ' ';
      }
    }
  }

  flushBlock();
  return blocks;
}
