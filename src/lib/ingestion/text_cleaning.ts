/**
 * Cleans extracted document text without changing the stored source file.
 *
 * Normalizes line endings and whitespace, removes control/zero-width characters
 * and obvious standalone page-number markers, and collapses consecutive blank
 * lines to a single paragraph separator. The function is deterministic and
 * pure so parser and chunking tests can assert exact output.
 */
const PAGE_MARKER_PATTERNS: readonly RegExp[] = [
  /^第\s*\d+\s*页(?:\s*[/／]\s*共\s*\d+\s*页)?$/u,
  /^共\s*\d+\s*页(?:\s*[/／]\s*第\s*\d+\s*页)?$/u,
  /^page\s+\d+(?:\s+(?:of|\/)\s*\d+)?$/iu,
  /^-\s*\d+\s*-$/u,
  /^\d+\s*\/\s*\d+$/u,
];

/** Collapses inline whitespace for headings, list labels and metadata values. */
export function collapseInlineWhitespace(value: string): string {
  return value.replace(/[\s\u00a0]+/gu, ' ').trim();
}

function isPageMarker(line: string): boolean {
  return PAGE_MARKER_PATTERNS.some((pattern) => pattern.test(line));
}

/** Cleans extracted text for retrieval while keeping paragraph boundaries. */
export function cleanExtractedText(input: string): string {
  const normalized = input
    .replace(/^\ufeff/u, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, ' ')
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, ' ');

  const lines: string[] = [];
  let previousWasBlank = true;
  for (const rawLine of normalized.split('\n')) {
    const line = rawLine.replace(/[ \t]+/g, ' ').trim();
    if (line && isPageMarker(line)) {
      continue;
    }
    if (line.length === 0) {
      if (!previousWasBlank) {
        lines.push('');
        previousWasBlank = true;
      }
      continue;
    }
    lines.push(line);
    previousWasBlank = false;
  }

  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.join('\n').trim();
}

/**
 * Removes repeated running headers/footers across explicit page boundaries.
 * Only the first or last non-empty line of each page participates, and a line
 * must appear on at least three pages and at least half of the pages before it
 * is treated as a margin artifact.
 */
export function stripRepeatedPageMargins(pageTexts: readonly string[]): string[] {
  if (pageTexts.length < 3) {
    return [...pageTexts];
  }

  const signatures = new Map<string, { first: number; last: number }>();
  const pageLines = pageTexts.map((text) =>
    text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => collapseInlineWhitespace(line)),
  );

  const record = (line: string | undefined, kind: 'first' | 'last') => {
    if (!line || line.length > 120) {
      return;
    }
    const entry = signatures.get(line) ?? { first: 0, last: 0 };
    entry[kind] += 1;
    signatures.set(line, entry);
  };

  for (const lines of pageLines) {
    const nonEmpty = lines.filter((line) => line.length > 0);
    record(nonEmpty[0], 'first');
    if (nonEmpty.length > 1) {
      record(nonEmpty[nonEmpty.length - 1], 'last');
    }
  }

  const repeated = new Set<string>();
  const minimumPages = Math.max(3, Math.ceil(pageTexts.length / 2));
  for (const [line, counts] of signatures) {
    if (counts.first >= minimumPages || counts.last >= minimumPages) {
      repeated.add(line);
    }
  }
  if (repeated.size === 0) {
    return [...pageTexts];
  }

  return pageLines.map((lines) => {
    let start = 0;
    let end = lines.length;
    while (start < end && lines[start] === '') {
      start += 1;
    }
    while (end > start && lines[end - 1] === '') {
      end -= 1;
    }
    if (start < end && repeated.has(lines[start] ?? '')) {
      start += 1;
    }
    if (end - 1 > start && repeated.has(lines[end - 1] ?? '')) {
      end -= 1;
    }
    return lines.slice(start, end).join('\n');
  });
}
