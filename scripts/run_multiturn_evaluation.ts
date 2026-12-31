import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { closeDb, getDb } from '../src/lib/db/client';
import * as schema from '../src/lib/db/schema';
import { chunkDocument } from '../src/lib/ingestion/chunking';
import { ModelGateway } from '../src/lib/model/gateway';
import { initializeDefaultModelsForNewUser } from '../src/lib/model/initialization';
import { resolveAutoSelectedModel } from '../src/lib/model/auto_select';
import { closeRedis } from '../src/lib/redis/client';
import { EMBEDDING_DIMENSION } from '../src/lib/model/provider_client';
import { AppError } from '../src/lib/errors/app_error';
import { getServerConfig } from '../src/lib/config/server';
import { searchKnowledgeChunks } from '../src/lib/retrieval/service';
import {
  QUERY_REWRITE_TIMEOUT_MS,
  rewriteRetrievalQuery,
  type QueryRewriteTurn,
} from '../src/lib/retrieval/query_rewrite';
import {
  aggregateRetrievalMetrics,
  computeQuestionRetrievalMetrics,
  type RetrievalMetricCase,
} from './eval_metrics';

/**
 * 多轮追问评测（查询改写前后对比）。
 *
 * 复用 ai_eval_v2 的四份语料，对每条带指代/省略的追问分别执行：
 * - 改写关闭：用追问原句检索；
 * - 改写开启：先走 rewriteRetrievalQuery 得到改写句（失败则回落原句），再检索。
 * 两臂都关闭重排（RAG_RERANK_ENABLED=false），只隔离“改写”这一个变量，
 * 用相同的 top_k / threshold / 融合权重比较 Recall@5、MRR、hit@5。
 */

interface MultiturnCase {
  id: string;
  category: string;
  history: QueryRewriteTurn[];
  question: string;
  expected_behavior: 'answer';
  expected_docs: string[];
  reference_rewrite?: string;
}

interface MultiturnFixture {
  version: string;
  generated_by: string;
  generated_at: string;
  description: string;
  source_dataset: string;
  documents: string[];
  cases: MultiturnCase[];
}

interface EvalDataset {
  version: string;
  documents: Array<{ id: string; name: string; format: string; content: string }>;
}

interface SourceDocument {
  id: string;
  name: string;
  format: string;
  content: string;
}

interface MultiturnOptions {
  fixturePath: string;
  outputPath: string;
  limit: number | null;
}

interface ArmResult {
  top5_docs: string[];
  citations: Array<{ document_name: string; chunk_index: number; similarity: number }>;
  recall_at_5: number | null;
  reciprocal_rank: number | null;
  hit_at_5: boolean | null;
}

function parseArgs(argv: string[]): MultiturnOptions {
  const options: MultiturnOptions = {
    fixturePath: 'tests/fixtures/ai_eval_v2_multiturn.json',
    outputPath: 'output/eval_v2_multiturn.json',
    limit: null,
  };
  for (const arg of argv) {
    if (arg.startsWith('--fixture=')) {
      options.fixturePath = arg.slice('--fixture='.length);
    } else if (arg.startsWith('--output=')) {
      options.outputPath = arg.slice('--output='.length);
    } else if (arg.startsWith('--limit=')) {
      const value = Number(arg.slice('--limit='.length));
      if (!Number.isInteger(value) || value <= 0) {
        throw new Error('--limit 必须为正整数');
      }
      options.limit = value;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return options;
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function loadFixture(path: string): { fixture: MultiturnFixture; sha256: string } {
  const raw = readFileSync(path, 'utf8');
  const fixture = JSON.parse(raw) as MultiturnFixture;
  if (!Array.isArray(fixture.cases) || fixture.cases.length === 0) {
    throw new Error('多轮评测集没有用例');
  }
  return { fixture, sha256: createHash('sha256').update(raw).digest('hex') };
}

function loadSourceDocuments(path: string): { dataset: EvalDataset; sha256: string } {
  const raw = readFileSync(path, 'utf8');
  const dataset = JSON.parse(raw) as EvalDataset;
  if (!Array.isArray(dataset.documents) || dataset.documents.length === 0) {
    throw new Error('来源评测集没有资料');
  }
  return { dataset, sha256: createHash('sha256').update(raw).digest('hex') };
}

/** 与 run_ai_evaluation 相同的 AMD 请求节流：把等待放进每次 fetch 里串行排队。 */
function installAmdPacer(): () => void {
  const originalFetch = globalThis.fetch;
  const intervalMs = Math.max(
    0,
    Number(
      process.env.EVAL_AMD_REQUEST_INTERVAL_MS ?? process.env.EVAL_MIN_REQUEST_INTERVAL_MS ?? 0,
    ),
  );
  let nextAmdRequestAt = 0;
  const pacedFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (intervalMs > 0 && url.includes('developer.amd.com.cn')) {
      const now = Date.now();
      const scheduledAt = Math.max(now, nextAmdRequestAt);
      nextAmdRequestAt = scheduledAt + intervalMs;
      if (scheduledAt > now) {
        await sleep(scheduledAt - now);
      }
    }
    return originalFetch(input, init);
  };
  globalThis.fetch = pacedFetch;
  return () => {
    globalThis.fetch = originalFetch;
  };
}

function isRetryableModelUnavailable(error: unknown): boolean {
  return (
    error instanceof AppError &&
    error.code === 'MODEL_UNAVAILABLE' &&
    error.details?.retryable === true
  );
}

async function embedCorpusWithRetry(
  userId: string,
  texts: string[],
): Promise<{ embeddings: number[][]; retries: number }> {
  const retryDelaysMs = [20_000, 65_000, 90_000, 120_000];
  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      const embeddings = await ModelGateway.embedTexts(userId, texts, { batchSize: 8 });
      return { embeddings, retries: attempt };
    } catch (error) {
      const delayMs = retryDelaysMs[attempt];
      if (!isRetryableModelUnavailable(error) || delayMs === undefined) {
        throw error;
      }
      process.stdout.write(
        `[multiturn] 向量化语料遇到限流/暂时不可用，${Math.round(delayMs / 1000)} 秒后重试（第 ${attempt + 1} 次）\n`,
      );
      await sleep(delayMs);
    }
  }
  throw new Error('向量化语料重试耗尽');
}

async function cleanupUser(userId: string): Promise<void> {
  const db = getDb();
  await db.transaction(async (tx) => {
    await tx.delete(schema.feedbacks).where(eq(schema.feedbacks.userId, userId));
    await tx.delete(schema.retrievalLogs).where(eq(schema.retrievalLogs.userId, userId));
    await tx.delete(schema.usageEvents).where(eq(schema.usageEvents.userId, userId));
    await tx.delete(schema.memories).where(eq(schema.memories.userId, userId));
    await tx.delete(schema.memorySettings).where(eq(schema.memorySettings.userId, userId));
    await tx.delete(schema.userSettings).where(eq(schema.userSettings.userId, userId));
    await tx.delete(schema.chatRuns).where(eq(schema.chatRuns.userId, userId));
    await tx.delete(schema.chatSessions).where(eq(schema.chatSessions.userId, userId));
    await tx.delete(schema.importJobs).where(eq(schema.importJobs.userId, userId));
    await tx.delete(schema.chunks).where(eq(schema.chunks.userId, userId));
    await tx.delete(schema.documents).where(eq(schema.documents.userId, userId));
    await tx.delete(schema.knowledgeBases).where(eq(schema.knowledgeBases.userId, userId));
    await tx.delete(schema.models).where(eq(schema.models.userId, userId));
    await tx.delete(schema.modelServices).where(eq(schema.modelServices.userId, userId));
    await tx.delete(schema.idempotencyKeys).where(eq(schema.idempotencyKeys.userId, userId));
    await tx.delete(schema.auditLogs).where(eq(schema.auditLogs.actorUserId, userId));
    await tx.delete(schema.auditLogs).where(eq(schema.auditLogs.targetUserId, userId));
    await tx.delete(schema.accounts).where(eq(schema.accounts.userId, userId));
    await tx.delete(schema.sessions).where(eq(schema.sessions.userId, userId));
    await tx.delete(schema.users).where(eq(schema.users.id, userId));
  });
}

async function runRetrieval(input: {
  userId: string;
  kbId: string;
  query: string;
  originalQuery: string;
  rewrittenQuery: string | null;
  requestId: string;
}): Promise<ArmResult> {
  const config = getServerConfig();
  const result = await searchKnowledgeChunks({
    userId: input.userId,
    kbIds: [input.kbId],
    query: input.query,
    originalQuery: input.originalQuery,
    rewrittenQuery: input.rewrittenQuery,
    topK: config.rag.topK,
    threshold: config.rag.similarityThreshold,
    searchMode: 'hybrid',
    keywordWeight: config.rag.hybridKeywordWeight,
    vectorWeight: config.rag.hybridVectorWeight,
    requestId: input.requestId,
    rerank: {
      enabled: false,
      threshold: config.rag.rerankThreshold,
      timeoutMs: config.rag.rerankTimeoutMs,
      candidateLimit: config.rag.rerankCandidateLimit,
    },
  });
  const top5Docs = result.citations.map((citation) => citation.document_name);
  return {
    top5_docs: top5Docs,
    citations: result.citations.map((citation) => ({
      document_name: citation.document_name,
      chunk_index: citation.chunk_index,
      similarity: Number(citation.similarity.toFixed(4)),
    })),
    recall_at_5: null,
    reciprocal_rank: null,
    hit_at_5: null,
  };
}

function withMetrics(result: ArmResult, expectedDocs: string[]): ArmResult {
  const metrics = computeQuestionRetrievalMetrics(expectedDocs, result.top5_docs);
  return {
    ...result,
    recall_at_5: metrics.recall_at_5,
    reciprocal_rank: metrics.reciprocal_rank,
    hit_at_5: metrics.hit_at_5,
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const fixturePath = resolve(process.cwd(), options.fixturePath);
  const outputPath = resolve(process.cwd(), options.outputPath);
  const { fixture, sha256: fixtureSha256 } = loadFixture(fixturePath);
  const sourceDatasetPath = resolve(process.cwd(), fixture.source_dataset);
  const { dataset: sourceDataset, sha256: sourceSha256 } = loadSourceDocuments(sourceDatasetPath);
  const documentByName = new Map<string, SourceDocument>(
    sourceDataset.documents.map((doc) => [doc.name, doc]),
  );
  const documents: SourceDocument[] = fixture.documents.map((name) => {
    const doc = documentByName.get(name);
    if (!doc) {
      throw new Error(`来源评测集缺少资料：${name}`);
    }
    return doc;
  });
  const cases = options.limit ? fixture.cases.slice(0, options.limit) : fixture.cases;

  // 隔离变量：两臂都关闭重排；改写以显式函数调用执行。
  process.env.RAG_RERANK_ENABLED = 'false';
  const config = getServerConfig();
  const amdRequestIntervalMs = Math.max(
    0,
    Number(
      process.env.EVAL_AMD_REQUEST_INTERVAL_MS ?? process.env.EVAL_MIN_REQUEST_INTERVAL_MS ?? 0,
    ),
  );
  // 评测节流会把排队等待计入超时；生产默认仍是 800ms，由 EVAL_QUERY_REWRITE_TIMEOUT_MS 放大。
  const rewriteTimeoutMs = Math.max(
    QUERY_REWRITE_TIMEOUT_MS,
    Number(process.env.EVAL_QUERY_REWRITE_TIMEOUT_MS ?? 60_000),
  );

  const db = getDb();
  const runToken = randomUUID().slice(0, 8);
  let userId: string | null = null;
  const restoreFetch = installAmdPacer();
  try {
    const now = new Date();
    const [user] = await db
      .insert(schema.users)
      .values({
        email: `multiturn.${runToken}@eval.invalid`,
        displayName: `多轮评测临时用户 ${runToken}`,
        role: 'user',
        status: 'active',
        emailVerified: true,
        emailVerifiedAt: now,
        lastActiveAt: now,
      })
      .returning({ id: schema.users.id });
    if (!user) {
      throw new Error('无法创建多轮评测临时用户');
    }
    userId = user.id;
    const initialized = await initializeDefaultModelsForNewUser(userId, { ipHash: null });
    if (!initialized.initialized) {
      throw new Error('默认模型预设未初始化，请检查 config/.env.local 中 AI 配置');
    }
    const kbEmbeddingModel = await resolveAutoSelectedModel(userId, 'embedding');
    const [kb] = await db
      .insert(schema.knowledgeBases)
      .values({
        userId,
        name: `多轮评测语料 ${runToken}`,
        description: `来自 ${sourceDataset.version} 的脱敏评测语料`,
        embeddingModelId: kbEmbeddingModel.model_id,
        kbType: 'dataset',
        status: 'active',
      })
      .returning({ id: schema.knowledgeBases.id });
    if (!kb) {
      throw new Error('无法创建多轮评测知识库');
    }

    const preparedDocs = documents.map((doc) => {
      const chunks = chunkDocument({ blocks: [{ text: doc.content, metadata: {} }] });
      if (chunks.length === 0) {
        throw new Error(`资料 ${doc.name} 分块为空`);
      }
      return { doc, chunks };
    });
    const allChunkTexts = preparedDocs.flatMap((item) => item.chunks.map((chunk) => chunk.text));
    const embeddingResult = await embedCorpusWithRetry(userId, allChunkTexts);
    if (embeddingResult.embeddings.length !== allChunkTexts.length) {
      throw new Error('语料向量数量不匹配');
    }
    let embeddingOffset = 0;
    for (const { doc, chunks } of preparedDocs) {
      const [insertedDoc] = await db
        .insert(schema.documents)
        .values({
          userId,
          kbId: kb.id,
          name: doc.name,
          docType: 'document',
          format: doc.format,
          mimeType: 'text/plain',
          sizeBytes: Buffer.byteLength(doc.content, 'utf8'),
          source: 'custom_text',
          contentHash: createHash('sha256').update(doc.content).digest('hex'),
          rawText: doc.content,
          status: 'indexed',
          chunkCount: chunks.length,
          tags: ['multiturn-eval', fixture.version],
          isDisabled: false,
        })
        .returning({ id: schema.documents.id });
      if (!insertedDoc) {
        throw new Error(`无法创建资料 ${doc.name}`);
      }
      for (let index = 0; index < chunks.length; index += 1) {
        const chunk = chunks[index];
        const embedding = embeddingResult.embeddings[embeddingOffset + index];
        if (!chunk || !embedding || embedding.length !== EMBEDDING_DIMENSION) {
          throw new Error(`资料 ${doc.name} 的向量维度异常`);
        }
        await db.insert(schema.chunks).values({
          userId,
          documentId: insertedDoc.id,
          kbId: kb.id,
          chunkIndex: chunk.chunk_index,
          text: chunk.text,
          tokenCount: Math.ceil(chunk.text.length * 0.75),
          tags: ['multiturn-eval', fixture.version],
          metadataJson: { ...chunk.metadata, eval_document_id: doc.id },
          enabled: true,
          contentHash: chunk.content_hash,
          embedding,
          indexStatus: 'indexed',
        });
      }
      embeddingOffset += chunks.length;
    }
    process.stdout.write(
      `[multiturn] 语料已写入 ${allChunkTexts.length} 个分块；开始 ${cases.length} 条追问（改写超时 ${rewriteTimeoutMs}ms）\n`,
    );

    const caseResults: Array<Record<string, unknown>> = [];
    const offMetricCases: RetrievalMetricCase[] = [];
    const onMetricCases: RetrievalMetricCase[] = [];
    for (const testCase of cases) {
      const requestBase = `multiturn_${runToken}_${testCase.id}`;
      const off = withMetrics(
        await runRetrieval({
          userId,
          kbId: kb.id,
          query: testCase.question,
          originalQuery: testCase.question,
          rewrittenQuery: null,
          requestId: `${requestBase}_off`,
        }),
        testCase.expected_docs,
      );
      const rewrite = await rewriteRetrievalQuery({
        userId,
        question: testCase.question,
        history: testCase.history,
        timeoutMs: rewriteTimeoutMs,
        requestId: `${requestBase}_rewrite`,
      });
      const on = withMetrics(
        await runRetrieval({
          userId,
          kbId: kb.id,
          query: rewrite.query,
          originalQuery: testCase.question,
          rewrittenQuery: rewrite.rewritten ? rewrite.query : null,
          requestId: `${requestBase}_on`,
        }),
        testCase.expected_docs,
      );
      offMetricCases.push({
        category: testCase.category,
        expected_behavior: 'answer',
        expected_docs: testCase.expected_docs,
        retrieved_document_names: off.top5_docs,
      });
      onMetricCases.push({
        category: testCase.category,
        expected_behavior: 'answer',
        expected_docs: testCase.expected_docs,
        retrieved_document_names: on.top5_docs,
      });
      caseResults.push({
        id: testCase.id,
        category: testCase.category,
        question: testCase.question,
        history_turns: testCase.history.length,
        expected_docs: testCase.expected_docs,
        reference_rewrite: testCase.reference_rewrite ?? null,
        rewrite: {
          rewritten: rewrite.rewritten,
          reason: rewrite.reason,
          query: rewrite.query,
          latency_ms: rewrite.latencyMs,
          history_turns: rewrite.historyTurns,
        },
        rewrite_off: off,
        rewrite_on: on,
      });
      process.stdout.write(
        `[multiturn] ${testCase.id} off=${off.recall_at_5} on=${on.recall_at_5} rewritten=${rewrite.rewritten}(${rewrite.reason}) query=${rewrite.query}\n`,
      );
    }

    const offMetrics = aggregateRetrievalMetrics(offMetricCases);
    const onMetrics = aggregateRetrievalMetrics(onMetricCases);
    const delta = (
      key: 'recall_at_1' | 'recall_at_3' | 'recall_at_5' | 'mrr' | 'hit_at_5',
    ): number => {
      const before = offMetrics[key] ?? 0;
      const after = onMetrics[key] ?? 0;
      return round4(after - before);
    };
    const appliedCount = caseResults.filter(
      (item) => (item.rewrite as { rewritten: boolean }).rewritten,
    ).length;
    const recallImproved = (onMetrics.recall_at_5 ?? 0) > (offMetrics.recall_at_5 ?? 0);
    const report = {
      version: fixture.version,
      generated_at: new Date().toISOString(),
      dataset: {
        fixture_path: options.fixturePath,
        fixture_sha256: fixtureSha256,
        source_dataset_path: fixture.source_dataset,
        source_dataset_sha256: sourceSha256,
        source_dataset_version: sourceDataset.version,
        case_count: fixture.cases.length,
        evaluated_case_count: cases.length,
        corpus_chunk_count: allChunkTexts.length,
        description: fixture.description,
      },
      run: {
        mode: cases.length === fixture.cases.length ? 'full' : 'partial',
        embedding_model: {
          provider: process.env.AI_EMBEDDING_PROVIDER ?? 'unknown',
          model: process.env.AI_EMBEDDING_MODEL ?? 'unknown',
        },
        embedding_setup_retries: embeddingResult.retries,
        amd_request_interval_ms: amdRequestIntervalMs,
        rag_parameters: {
          search_mode: 'hybrid',
          rerank_enabled: false,
          top_k: config.rag.topK,
          threshold: config.rag.similarityThreshold,
          keyword_weight: config.rag.hybridKeywordWeight,
          vector_weight: config.rag.hybridVectorWeight,
          query_rewrite_production_timeout_ms: QUERY_REWRITE_TIMEOUT_MS,
          query_rewrite_eval_timeout_ms: rewriteTimeoutMs,
        },
        parameter_notes: [
          '两臂都关闭重排且用同一语料、同一 top_k/threshold/融合权重，只隔离“多轮查询改写”变量。',
          `改写开启臂每案先调用一次真实对话模型的查询改写；本次改写超时设为 ${rewriteTimeoutMs}ms，仅因为 EVAL_AMD_REQUEST_INTERVAL_MS=${amdRequestIntervalMs}ms 的限流排队会算进改写预算；生产默认预算固定为 ${QUERY_REWRITE_TIMEOUT_MS}ms，超时/失败回落原句。`,
          '历史轮次直接来自评测集（每案 1 轮，回答为资料要点的简短摘录），未真实调用对话生成历史。',
          'reference_rewrite 是人工参考写法，不参与判定；判定只看期望文档是否出现在 top5 引用。',
        ],
      },
      metrics: {
        rewrite_off: offMetrics,
        rewrite_on: onMetrics,
        delta: {
          recall_at_1: delta('recall_at_1'),
          recall_at_3: delta('recall_at_3'),
          recall_at_5: delta('recall_at_5'),
          mrr: delta('mrr'),
          hit_at_5: delta('hit_at_5'),
        },
        rewrite_applied_count: appliedCount,
        recall_at_5_improved: recallImproved,
      },
      cases: caseResults,
    };
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    process.stdout.write(
      `[multiturn] 完成：off recall@5=${offMetrics.recall_at_5} mrr=${offMetrics.mrr} → on recall@5=${onMetrics.recall_at_5} mrr=${onMetrics.mrr}；改写生效 ${appliedCount}/${cases.length}；提升=${recallImproved}；输出=${options.outputPath}\n`,
    );
  } finally {
    restoreFetch();
    if (userId) {
      try {
        await cleanupUser(userId);
      } catch (error) {
        process.stderr.write(
          `[multiturn] 清理临时评测用户失败：${error instanceof Error ? error.message : 'unknown'}\n`,
        );
      }
    }
    await closeRedis().catch(() => {});
    await closeDb().catch(() => {});
  }
}

const envFile = process.env.CONFIG_ENV_FILE
  ? resolve(process.cwd(), process.env.CONFIG_ENV_FILE)
  : resolve(process.cwd(), 'config/.env.local');
if (existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

try {
  await main();
} catch (error) {
  process.stderr.write(
    `[multiturn] 执行失败：${error instanceof Error ? error.message : 'unknown error'}\n`,
  );
  process.exitCode = 1;
}
