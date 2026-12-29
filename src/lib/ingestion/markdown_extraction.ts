import type { ChunkMetadata, ParsedTextBlock } from './chunking';
import { collapseInlineWhitespace } from './text_cleaning';

function stripInlineMarkdown(raw: string): string {
  let text = raw;
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  text = text.replace(/`([^`]+)`/g, '$1');
  text = text.replace(/(\*\*|__)(.*?)\1/g, '$2');
  text = text.replace(/\*([^*]+)\*/g, '$1');
  text = text.replace(/(^|[^\w])_([^_]+)_(?=[^\w]|$)/gu, '$1$2');
  text = text.replace(/~~(.*?)~~/g, '$1');
  text = text.replace(/\\([\\`*_{}\[\]()#+\-.!|>])/g, '$1');
  return text;
}

function splitTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => collapseInlineWhitespace(stripInlineMarkdown(cell)))
    .filter((cell) => cell.length > 0);
}

function isTableRowLine(line: string): boolean {
  return /^\s*\|.*\|\s*$/u.test(line);
}

function isTableSeparatorLine(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/u.test(line);
}

/**
 * Converts Markdown into visible text blocks with nearest-heading metadata.
 *
 * Pipe tables stay grouped as one table block whose metadata carries the header
 * cells, fenced code blocks are tagged `region=code` and `$$...$$` blocks are
 * tagged `region=formula`; other prose/list blocks keep the legacy shape.
 */
export function extractMarkdownBlocks(markdown: string): ParsedTextBlock[] {
  const lines = markdown
    .replace(/^\ufeff/u, '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const blocks: ParsedTextBlock[] = [];
  let currentHeading: string | undefined;
  let paragraphLines: string[] = [];
  let inFence = false;
  let fenceLines: string[] = [];

  const metadata = (): ChunkMetadata => (currentHeading ? { heading: currentHeading } : {});

  const flushParagraph = () => {
    if (paragraphLines.length === 0) {
      return;
    }
    const text = collapseInlineWhitespace(stripInlineMarkdown(paragraphLines.join(' ')));
    paragraphLines = [];
    if (text) {
      blocks.push({ text, metadata: metadata() });
    }
  };

  const flushFence = () => {
    const text = fenceLines.join('\n').trim();
    fenceLines = [];
    if (text) {
      blocks.push({ text, metadata: { ...metadata(), region: 'code' } });
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index] ?? '';
    const line = rawLine.replace(/\s+$/u, '');
    if (/^\s*(```|~~~)/u.test(line)) {
      if (inFence) {
        flushFence();
        inFence = false;
      } else {
        flushParagraph();
        inFence = true;
      }
      continue;
    }
    if (inFence) {
      fenceLines.push(rawLine);
      continue;
    }
    if (/^\s*$/u.test(line)) {
      flushParagraph();
      continue;
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/u.test(line)) {
      flushParagraph();
      continue;
    }

    const headingMatch = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/u.exec(line);
    if (headingMatch) {
      flushParagraph();
      const heading = collapseInlineWhitespace(stripInlineMarkdown(headingMatch[2] ?? ''));
      if (heading) {
        currentHeading = heading;
        blocks.push({ text: heading, metadata: { heading } });
      }
      continue;
    }

    // Inline `$$formula$$` or a multi-line `$$ ... $$` block becomes a formula region.
    const inlineMath = /^\s*\$\$(.+?)\$\$\s*$/u.exec(line);
    if (inlineMath) {
      flushParagraph();
      const formula = (inlineMath[1] ?? '').trim();
      if (formula) {
        blocks.push({ text: formula, metadata: { ...metadata(), region: 'formula' } });
      }
      continue;
    }
    if (/^\s*\$\$/u.test(line)) {
      flushParagraph();
      const formulaLines: string[] = [];
      const openingRest = line
        .replace(/^\s*\$\$/, '')
        .replace(/\$\$\s*$/u, '')
        .trim();
      if (openingRest) {
        formulaLines.push(openingRest);
      }
      let cursor = index + 1;
      let closed = false;
      while (cursor < lines.length) {
        const candidate = (lines[cursor] ?? '').replace(/\s+$/u, '');
        if (/\$\$\s*$/u.test(candidate)) {
          const before = candidate.replace(/\$\$\s*$/u, '').trim();
          if (before) {
            formulaLines.push(before);
          }
          closed = true;
          break;
        }
        formulaLines.push(lines[cursor] ?? '');
        cursor += 1;
      }
      const formula = formulaLines.join('\n').trim();
      if (formula) {
        blocks.push({ text: formula, metadata: { ...metadata(), region: 'formula' } });
      }
      index = closed ? cursor : lines.length - 1;
      continue;
    }

    // A pipe header row followed by a separator row starts one table block.
    if (
      isTableRowLine(line) &&
      index + 1 < lines.length &&
      isTableSeparatorLine(lines[index + 1] ?? '')
    ) {
      flushParagraph();
      const headerCells = splitTableCells(line);
      if (headerCells.length === 0) {
        continue;
      }
      const tableLines: string[] = [headerCells.join(' | ')];
      let cursor = index + 2;
      while (cursor < lines.length && isTableRowLine(lines[cursor] ?? '')) {
        const cells = splitTableCells(lines[cursor] ?? '');
        if (cells.length > 0) {
          tableLines.push(cells.join(' | '));
        }
        cursor += 1;
      }
      blocks.push({
        text: tableLines.join('\n'),
        metadata: { ...metadata(), region: 'table', table_header: headerCells },
      });
      index = cursor - 1;
      continue;
    }

    const listMatch = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/u.exec(line);
    if (listMatch) {
      flushParagraph();
      const item = collapseInlineWhitespace(stripInlineMarkdown(listMatch[1] ?? ''));
      if (item) {
        blocks.push({ text: `- ${item}`, metadata: metadata() });
      }
      continue;
    }

    if (isTableSeparatorLine(line)) {
      flushParagraph();
      continue;
    }
    if (isTableRowLine(line)) {
      flushParagraph();
      const cells = splitTableCells(line);
      if (cells.length > 0) {
        blocks.push({ text: cells.join(' | '), metadata: metadata() });
      }
      continue;
    }

    paragraphLines.push(line.replace(/^\s*>\s?/u, ''));
  }

  if (inFence) {
    flushFence();
  }
  flushParagraph();
  return blocks;
}
