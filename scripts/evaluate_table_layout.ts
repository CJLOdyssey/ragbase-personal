import fs from 'node:fs';
import { chunkDocument } from '../src/lib/ingestion/chunking';
import { parseDocument } from '../src/lib/ingestion/document_parser';

/**
 * 评测集 v2 的表格与版面结构指标：
 * - 语料侧：表格数据行完整率、含表格块数量、含表头行比例、带 table_header 元数据块数、版面区域分布；
 * - 引用侧（table 类用例）：引用总数、accurate 数、命中题面证据词的引用数，以及其中“表头 + 命中行完整在同一块内”的自含数。
 * 改前用 --pipeline=legacy（raw 文本单块分块，对应 output/eval_v2_rerank.json），改后用默认 --pipeline=parse（parseDocument → chunkDocument）。
 */

const args = new Map(
  process.argv.slice(2).map((item) => {
    const [key, ...rest] = item.replace(/^--/, '').split('=');
    return [key, rest.join('=')];
  }),
);
const reportPath = args.get('report') ?? 'output/eval_v2_batch9.json';
const outputPath = args.get('output') ?? 'output/table_layout_after.json';
const pipeline = args.get('pipeline') ?? 'parse';

interface EvalPoint {
  label: string;
  includesAny: string[];
}
interface EvalCase {
  id: string;
  category: string;
  points?: EvalPoint[];
  expected_docs: string[];
}
interface EvalDataset {
  documents: { name: string; content: string }[];
  cases: EvalCase[];
}
interface EvalReport {
  cases: {
    id: string;
    category: string;
    expected_docs: string[];
    citations?: { document_name: string; chunk_index: number; accurate: boolean }[];
  }[];
}
interface Table {
  header: string;
  rows: string[];
}
interface PreparedDoc {
  tables: Table[];
  chunks: { text: string; region?: string }[];
}

const round = (value: number) => Math.round(value * 10000) / 10000;
const norm = (value: string) => value.replace(/[\s|]+/g, '');

function parseTables(content: string): Table[] {
  const lines = content.split('\n');
  const tables: Table[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? '').trim();
    const next = (lines[i + 1] ?? '').trim();
    if (line.startsWith('|') && /^\|?\s*:?-{3,}/.test(next)) {
      const rows: string[] = [];
      let j = i + 2;
      while (j < lines.length && (lines[j] ?? '').trim().startsWith('|')) {
        rows.push((lines[j] ?? '').trim());
        j += 1;
      }
      tables.push({ header: line, rows });
      i = j - 1;
    }
  }
  return tables;
}

const dataset = JSON.parse(
  fs.readFileSync('tests/fixtures/ai_eval_v2.json', 'utf8'),
) as EvalDataset;
const report = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as EvalReport;
const includesByCase = new Map<string, string[]>(
  dataset.cases.map((item) => [
    item.id,
    (item.points ?? []).flatMap((point) => point.includesAny ?? []),
  ]),
);

const docs = new Map<string, PreparedDoc>();
const regionCounts: Record<string, number> = {};
let totalRows = 0;
let intactRows = 0;
let tableBearingChunks = 0;
let headerChunks = 0;
let tableChunksWithHeaderMetadata = 0;

for (const doc of dataset.documents) {
  const chunks =
    pipeline === 'legacy'
      ? chunkDocument({ blocks: [{ text: doc.content, metadata: {} }] }).map((chunk) => ({
          text: chunk.text,
          region: chunk.metadata.region,
        }))
      : chunkDocument({
          blocks: (
            await parseDocument({
              format: 'md',
              buffer: Buffer.from(doc.content, 'utf8'),
            })
          ).blocks,
        }).map((chunk) => ({ text: chunk.text, region: chunk.metadata.region }));
  const tables = parseTables(doc.content);
  docs.set(doc.name, { tables, chunks });
  for (const chunk of chunks) {
    const key = chunk.region ?? 'none';
    regionCounts[key] = (regionCounts[key] ?? 0) + 1;
  }
  for (const table of tables) {
    for (const row of table.rows) {
      totalRows += 1;
      if (chunks.some((chunk) => norm(chunk.text).includes(norm(row)))) intactRows += 1;
    }
    for (const chunk of chunks) {
      if (table.rows.some((row) => norm(chunk.text).includes(norm(row)))) {
        tableBearingChunks += 1;
        if (norm(chunk.text).includes(norm(table.header))) headerChunks += 1;
        if (chunk.region === 'table') tableChunksWithHeaderMetadata += 1;
      }
    }
  }
}

let citedTotal = 0;
let citedAccurate = 0;
let citedEvidence = 0;
let citedSelfContained = 0;
const misses: { case: string; chunk_index: number; reason: string }[] = [];
for (const item of report.cases) {
  if (item.category !== 'table') continue;
  const prepared = docs.get(item.expected_docs[0] ?? '');
  if (!prepared) continue;
  const terms = includesByCase.get(item.id) ?? [];
  for (const citation of item.citations ?? []) {
    citedTotal += 1;
    if (citation.accurate) citedAccurate += 1;
    const chunk = prepared.chunks[citation.chunk_index]?.text ?? '';
    if (!terms.some((term) => norm(chunk).includes(norm(term)))) continue;
    citedEvidence += 1;
    let ok = false;
    for (const table of prepared.tables) {
      const matched = table.rows.filter((row) =>
        terms.some((term) => norm(row).includes(norm(term))),
      );
      if (matched.length === 0) continue;
      if (
        matched.every((row) => norm(chunk).includes(norm(row))) &&
        norm(chunk).includes(norm(table.header))
      ) {
        ok = true;
        break;
      }
    }
    if (ok) citedSelfContained += 1;
    else
      misses.push({
        case: item.id,
        chunk_index: citation.chunk_index,
        reason: '未同时包含表头行与命中证据行',
      });
  }
}

const result = {
  generated_at: new Date().toISOString(),
  source_report: reportPath,
  pipeline,
  corpus: {
    total_rows: totalRows,
    intact_rows: intactRows,
    row_integrity_rate: totalRows > 0 ? round(intactRows / totalRows) : null,
    table_bearing_chunks: tableBearingChunks,
    table_bearing_chunks_with_header: headerChunks,
    table_chunk_header_rate:
      tableBearingChunks > 0 ? round(headerChunks / tableBearingChunks) : null,
    table_chunks_with_header_metadata: tableChunksWithHeaderMetadata,
    region_counts: regionCounts,
  },
  citation: {
    total_table_citations: citedTotal,
    accurate: citedAccurate,
    accuracy_rate: citedTotal > 0 ? round(citedAccurate / citedTotal) : null,
    evidence_citations: citedEvidence,
    self_contained: citedSelfContained,
    table_citation_self_contained_rate:
      citedEvidence > 0 ? round(citedSelfContained / citedEvidence) : null,
    misses,
  },
};

fs.mkdirSync(outputPath.replace(/\/[^/]+$/, ''), { recursive: true });
fs.writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`);
console.log(JSON.stringify(result, null, 2));
