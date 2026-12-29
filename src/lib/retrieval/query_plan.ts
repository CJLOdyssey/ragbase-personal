/**
 * Deterministic query classification and decomposition for retrieval.
 *
 * Complexity is decided before any model or database call:
 * - single_hop: the question asks one thing (one interrogative clause), kept whole;
 * - compound: two or more independent interrogative clauses, split into simple
 *   sub-queries that are retrieved in parallel and merged by chunk id.
 *
 * `out_of_scope` is decided after retrieval when the effective scope is empty or
 * zero chunks pass the threshold, and is only reported for observability and
 * offline misclassification statistics.
 */

export type RetrievalQueryComplexity = 'single_hop' | 'compound';
export type RetrievalQueryClassification = RetrievalQueryComplexity | 'out_of_scope';

export interface RetrievalQueryPlan {
  type: RetrievalQueryComplexity;
  /** Sub-queries of a compound question, in original order; single-hop stays empty. */
  subQueries: string[];
  reason: 'empty' | 'single_clause' | 'dependent_clause' | 'compound_split';
}

export const MAX_SUB_QUERIES = 4;

const INTERROGATIVE_CUES =
  /(?:什么|多少|多久|多长|多大|多高|多快|哪|谁|如何|怎么|怎样|是否|能否|可否|几|何时|为什么|为何|吗|呢|说明|列出|简述|介绍|描述|给出|告诉|解释|举例)/u;

const LEADING_CONNECTIVES =
  /^(?:另外|此外|同时|并且|而且|以及|还有|然后|接着|最后|首先|其次|请问|那么)\s*[，,、:：]?\s*/u;

const BRACKET_PAIRS: ReadonlyMap<string, string> = new Map([
  ['“', '”'],
  ['‘', '’'],
  ['「', '」'],
  ['『', '』'],
  ['(', ')'],
  ['（', '）'],
  ['[', ']'],
  ['【', '】'],
  ['《', '》'],
]);

const SENTENCE_SEPARATORS = new Set(['？', '?', '；', ';', '\n', '。']);

/** Splits a question on sentence boundaries while ignoring separators inside quotes/brackets. */
function splitClauses(query: string): string[] {
  const clauses: string[] = [];
  const closingStack: string[] = [];
  let buffer = '';
  const push = () => {
    const trimmed = buffer.trim();
    if (trimmed) {
      clauses.push(trimmed);
    }
    buffer = '';
  };
  for (const char of query) {
    const closing = BRACKET_PAIRS.get(char);
    if (closing) {
      closingStack.push(closing);
      buffer += char;
      continue;
    }
    if (closingStack.length > 0 && char === closingStack[closingStack.length - 1]) {
      closingStack.pop();
      buffer += char;
      continue;
    }
    if (closingStack.length === 0 && SENTENCE_SEPARATORS.has(char)) {
      push();
      continue;
    }
    buffer += char;
  }
  push();
  return clauses;
}

function cleanClause(clause: string): string {
  let text = clause
    .replace(/^[\s。.!！?？;；,，、:：]+/u, '')
    .replace(/[\s。.!！?？;；,，、:：]+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  let previous = '';
  while (text && text !== previous) {
    previous = text;
    text = text.replace(LEADING_CONNECTIVES, '').trim();
  }
  return text;
}

function isQuestionClause(clause: string): boolean {
  const compact = clause.replace(/\s+/gu, '');
  return compact.length >= 2 && INTERROGATIVE_CUES.test(compact);
}

function normalizeForCompare(value: string): string {
  return value.replace(/[\s。.!！?？;；,，、:：]+/gu, '');
}

/**
 * Classifies a retrieval query and returns sub-queries only when the question
 * contains at least two independent interrogative clauses. Never throws.
 */
export function classifyRetrievalQuery(query: string): RetrievalQueryPlan {
  const normalized = query.normalize('NFKC').trim();
  if (!normalized) {
    return { type: 'single_hop', subQueries: [], reason: 'empty' };
  }
  const clauses = splitClauses(normalized);
  if (clauses.length < 2) {
    return { type: 'single_hop', subQueries: [], reason: 'single_clause' };
  }
  const cleaned = clauses.map(cleanClause).filter((clause) => clause.length > 0);
  const questionClauses = cleaned.filter(isQuestionClause);
  if (questionClauses.length < 2) {
    return { type: 'single_hop', subQueries: [], reason: 'dependent_clause' };
  }
  const originalKey = normalizeForCompare(normalized);
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const clause of questionClauses) {
    const key = normalizeForCompare(clause);
    if (!key || key === originalKey || seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(clause);
  }
  if (unique.length < 2) {
    return { type: 'single_hop', subQueries: [], reason: 'dependent_clause' };
  }
  return {
    type: 'compound',
    subQueries: unique.slice(0, MAX_SUB_QUERIES),
    reason: 'compound_split',
  };
}

/** Applies the post-retrieval scope rule used by logs and evaluation reports. */
export function resolveRetrievalClassification(input: {
  complexity: RetrievalQueryComplexity;
  hitCount: number;
  scopeCount: number;
}): RetrievalQueryClassification {
  if (input.scopeCount === 0 || input.hitCount === 0) {
    return 'out_of_scope';
  }
  return input.complexity;
}
