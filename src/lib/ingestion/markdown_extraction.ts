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

/**
 * Converts Markdown into visible text blocks with nearest-heading metadata.
 *
 * The parser intentionally keeps only user-visible prose/list/table text and
 * skips fenced-code fence markers and horizontal rules. It is not an HTML
 * renderer, so embedded HTML is treated as plain source text and later cleaned
 * by the document parser's HTML extractor when appropriate.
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
      blocks.push({ text, metadata: metadata() });
    }
  };

  for (const rawLine of lines) {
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

    const listMatch = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/u.exec(line);
    if (listMatch) {
      flushParagraph();
      const item = collapseInlineWhitespace(stripInlineMarkdown(listMatch[1] ?? ''));
      if (item) {
        blocks.push({ text: `- ${item}`, metadata: metadata() });
      }
      continue;
    }

    if (/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/u.test(line)) {
      flushParagraph();
      continue;
    }
    if (/^\s*\|.*\|\s*$/u.test(line)) {
      flushParagraph();
      const cells = line
        .trim()
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => collapseInlineWhitespace(stripInlineMarkdown(cell)))
        .filter((cell) => cell.length > 0);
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
