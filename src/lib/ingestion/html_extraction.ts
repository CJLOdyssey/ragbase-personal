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

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

interface SelectorPart {
  tag: string | null;
  id: string | null;
  classes: string[];
}

interface ElementRange {
  contentStart: number;
  contentEnd: number;
  after: number;
}

const SELECTOR_PART_PATTERN = /^([a-zA-Z][a-zA-Z0-9-]*)?((?:[.#][a-zA-Z0-9_-]+)*)$/u;
const SELECTOR_SUFFIX_PATTERN = /[.#][a-zA-Z0-9_-]+/gu;
const ATTRIBUTE_PATTERN =
  /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/gu;

/** 解析受限 CSS 选择器：tag / .class / #id 及其后代组合，不支持属性与伪类。 */
function parseCssSelector(selector: string): SelectorPart[] | null {
  const parts: SelectorPart[] = [];
  for (const token of selector.trim().split(/\s+/u)) {
    if (!token) continue;
    const matched = SELECTOR_PART_PATTERN.exec(token);
    if (!matched) return null;
    const tag = matched[1] ? matched[1].toLowerCase() : null;
    const suffix = matched[2] ?? '';
    const classes: string[] = [];
    let id: string | null = null;
    for (const piece of suffix.match(SELECTOR_SUFFIX_PATTERN) ?? []) {
      if (piece.startsWith('#')) {
        if (id !== null) return null;
        id = piece.slice(1);
      } else {
        classes.push(piece.slice(1));
      }
    }
    if (!tag && id === null && classes.length === 0) return null;
    parts.push({ tag, id, classes });
  }
  return parts.length ? parts : null;
}

function readTagAttributes(rawTag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const body = rawTag.replace(/^\/?\s*[a-zA-Z][a-zA-Z0-9:-]*/u, '');
  for (const matched of body.matchAll(ATTRIBUTE_PATTERN)) {
    const name = matched[1]?.toLowerCase();
    if (!name) continue;
    const value = matched[2] ?? matched[3] ?? matched[4] ?? '';
    if (!attrs.has(name)) attrs.set(name, value);
  }
  return attrs;
}

function matchesSelectorPart(
  name: string,
  attrs: Map<string, string>,
  part: SelectorPart,
): boolean {
  if (part.tag && part.tag !== name) return false;
  if (part.id !== null && attrs.get('id') !== part.id) return false;
  if (part.classes.length) {
    const owned = new Set((attrs.get('class') ?? '').split(/\s+/u).filter(Boolean));
    if (!part.classes.every((cls) => owned.has(cls))) return false;
  }
  return true;
}

function findElementContentRange(
  html: string,
  tagStart: number,
  tagName: string,
): ElementRange | null {
  const tagEnd = findTagEnd(html, tagStart + 1);
  if (tagEnd === -1) return null;
  const rawTag = html.slice(tagStart + 1, tagEnd);
  if (VOID_TAGS.has(tagName) || /\/\s*$/u.test(rawTag)) {
    return { contentStart: tagEnd + 1, contentEnd: tagEnd + 1, after: tagEnd + 1 };
  }
  let depth = 1;
  let index = tagEnd + 1;
  while (index < html.length) {
    const next = html.indexOf('<', index);
    if (next === -1) break;
    if (html.startsWith('<!--', next)) {
      const commentEnd = html.indexOf('-->', next + 4);
      index = commentEnd === -1 ? html.length : commentEnd + 3;
      continue;
    }
    const tagEndAfter = findTagEnd(html, next + 1);
    if (tagEndAfter === -1) break;
    const raw = html.slice(next + 1, tagEndAfter).trim();
    const closing = raw.startsWith('/');
    const nameMatched = /^\/?\s*([a-zA-Z][a-zA-Z0-9:-]*)/u.exec(raw);
    const name = nameMatched?.[1]?.toLowerCase() ?? '';
    index = tagEndAfter + 1;
    if (!name) continue;
    if (!closing && SKIP_CONTENT_TAGS.has(name)) {
      index = findSkipTagEnd(html, name, index).afterTag;
      continue;
    }
    if (name !== tagName) continue;
    if (closing) {
      depth -= 1;
      if (depth === 0) {
        return { contentStart: tagEnd + 1, contentEnd: next, after: tagEndAfter + 1 };
      }
    } else if (!/\/\s*$/u.test(raw)) {
      depth += 1;
    }
  }
  return { contentStart: tagEnd + 1, contentEnd: html.length, after: html.length };
}

function searchSelectorScope(
  html: string,
  from: number,
  to: number,
  parts: SelectorPart[],
  depth: number,
): { start: number; end: number } | null {
  const part = parts[depth];
  if (!part) return null;
  let index = from;
  while (index < to) {
    const next = html.indexOf('<', index);
    if (next === -1 || next >= to) return null;
    if (
      html.startsWith('<!--', next) ||
      html.startsWith('<!', next) ||
      html.startsWith('<?', next)
    ) {
      const declarationEnd = html.indexOf('>', next + 2);
      index = declarationEnd === -1 ? html.length : declarationEnd + 1;
      continue;
    }
    const tagEnd = findTagEnd(html, next + 1);
    if (tagEnd === -1 || tagEnd >= to) return null;
    const raw = html.slice(next + 1, tagEnd).trim();
    if (raw.startsWith('/')) {
      index = tagEnd + 1;
      continue;
    }
    const nameMatched = /^([a-zA-Z][a-zA-Z0-9:-]*)/u.exec(raw);
    const name = nameMatched?.[1]?.toLowerCase() ?? '';
    if (!name) {
      index = tagEnd + 1;
      continue;
    }
    if (SKIP_CONTENT_TAGS.has(name)) {
      index = findSkipTagEnd(html, name, tagEnd + 1).afterTag;
      continue;
    }
    // 不匹配时只前进一个标签继续扫后代，命中时才计算元素范围。
    if (matchesSelectorPart(name, readTagAttributes(raw), part)) {
      const range = findElementContentRange(html, next, name);
      if (!range) return null;
      if (depth === parts.length - 1) {
        return { start: range.contentStart, end: range.contentEnd };
      }
      const inner = searchSelectorScope(
        html,
        range.contentStart,
        range.contentEnd,
        parts,
        depth + 1,
      );
      if (inner) return inner;
    }
    index = tagEnd + 1;
  }
  return null;
}

/**
 * 把整页 HTML 裁剪到 CSS 选择器命中的元素内部（F26）。
 * 只支持 tag / .class / #id 及其后代组合；匹配不到返回 null，由调用方明确报错，
 * 以免「填了选择器却静默按整页入库」。
 */
export function selectHtmlScope(
  html: string,
  selector: string,
): { start: number; end: number } | null {
  const parts = parseCssSelector(selector);
  if (!parts) return null;
  return searchSelectorScope(html, 0, html.length, parts, 0);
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
  let tableDepth = 0;
  let tableRows: Array<{ text: string; cells: string[] }> = [];
  let preDepth = 0;
  let mathDepth = 0;
  let mathText = '';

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
    if (inCell || headingTag || preDepth > 0 || mathDepth > 0 || tableDepth > 0) {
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
    } else if (mathDepth > 0) {
      mathText += decoded;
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

    if (tagName === 'table') {
      if (closing) {
        tableDepth = Math.max(0, tableDepth - 1);
        if (tableDepth === 0 && tableRows.length > 0) {
          const headerCells = tableRows[0]?.cells ?? [];
          emitBlock(tableRows.map((row) => row.text).join('\n'), {
            region: 'table',
            ...(headerCells.length > 0 ? { table_header: headerCells } : {}),
          });
          tableRows = [];
        }
      } else {
        flushBlock();
        tableDepth += 1;
        if (tableDepth === 1) {
          tableRows = [];
        }
      }
      continue;
    }

    if (tagName === 'pre') {
      if (closing) {
        preDepth = Math.max(0, preDepth - 1);
        if (preDepth === 0) {
          const code = blockText.trim();
          blockText = '';
          if (code) {
            emitBlock(code, { region: 'code' });
          }
        }
      } else {
        flushBlock();
        preDepth += 1;
      }
      continue;
    }

    if (tagName === 'math') {
      if (closing) {
        mathDepth = Math.max(0, mathDepth - 1);
        if (mathDepth === 0) {
          const formula = mathText.trim();
          mathText = '';
          if (formula) {
            emitBlock(formula, { region: 'formula' });
          }
        }
      } else {
        flushBlock();
        mathDepth += 1;
        if (mathDepth === 1) {
          mathText = '';
        }
      }
      continue;
    }

    if (tagName === 'tr') {
      if (closing) {
        const cells = rowCells.filter((cell) => cell.length > 0);
        const rowText = cells.join(' | ');
        if (rowText) {
          if (tableDepth > 0) {
            tableRows.push({ text: rowText, cells });
          } else {
            emitBlock(rowText);
          }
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

  if (tableDepth > 0 && tableRows.length > 0) {
    const headerCells = tableRows[0]?.cells ?? [];
    emitBlock(tableRows.map((row) => row.text).join('\n'), {
      region: 'table',
      ...(headerCells.length > 0 ? { table_header: headerCells } : {}),
    });
    tableRows = [];
  }
  flushBlock();
  return blocks;
}
