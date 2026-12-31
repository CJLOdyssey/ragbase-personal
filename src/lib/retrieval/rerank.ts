import 'server-only';
import { AppError } from '@/lib/errors/app_error';
import { resolveRerankModel } from '@/lib/model/auto_select';
import type { ResolvedModelConfig } from '@/lib/model/service';
import { recordUsageEvent } from '@/lib/usage/record';
import type { RankableCandidate, RankedCandidate } from './scoring';

/**
 * 候选池精排（GB/Z 253—2026 7.3.2）。
 *
 * 调用用户应用级检索配置选择的 rerank 模型（缺省取服务商顺序下首个启用 rerank
 * 模型；没有 rerank 模型时调用方关闭重排）。协议为 OpenAI/Cohere/Jina 兼容的
 * `POST ${baseUrl}/rerank`，请求 `{model, query, documents, top_n}`，响应
 * `{results: [{index, relevance_score}]}`。重排是检索链路的增强阶段而不是必需
 * 依赖：超时、上游失败或响应无法解析时返回 `applied: false`，由调用方回落到融合分。
 */

export const RERANK_MAX_EXCERPT_CHARS = 1200;
/** 重排模型至少要给出过半候选的分数，否则视为无效响应并回落。 */
const RERANK_MIN_SCORED_RATIO = 0.5;

export type RerankFallbackReason = 'timeout' | 'error' | 'invalid_response' | 'unavailable';

export interface RerankCandidateInput {
  /** 提示词里的 1 起始编号（保留兼容；重排 API 按候选数组下标 0 起始）。 */
  id: number;
  chunkId: string;
  documentName: string;
  chunkIndex: number;
  text: string;
}

export interface RerankOutcome {
  applied: boolean;
  /** chunkId → 归一化到 [0,1] 的重排分；未生效时为 null。 */
  scores: Map<string, number> | null;
  reason: RerankFallbackReason | null;
  latencyMs: number;
}

function compactExcerpt(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  const chars = Array.from(normalized);
  if (chars.length <= RERANK_MAX_EXCERPT_CHARS) {
    return normalized;
  }
  return `${chars.slice(0, RERANK_MAX_EXCERPT_CHARS).join('')}…`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Parses a rerank API response keyed by 0-based candidate index. Entries with
 * malformed shape/index/score invalidate the whole response; scores are clamped
 * to [0,1] and coverage must reach at least half of the candidates.
 */
export function parseRerankApiResults(
  payload: unknown,
  candidateCount: number,
): Map<number, number> | null {
  if (candidateCount <= 0 || !isRecord(payload) || !Array.isArray(payload.results)) {
    return null;
  }
  const entries = payload.results;
  if (entries.length === 0) {
    return null;
  }
  const scores = new Map<number, number>();
  for (const entry of entries) {
    if (!isRecord(entry)) {
      return null;
    }
    const index = entry.index;
    const relevance = entry.relevance_score;
    if (
      typeof index !== 'number' ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= candidateCount ||
      typeof relevance !== 'number' ||
      !Number.isFinite(relevance)
    ) {
      return null;
    }
    scores.set(index, Math.min(1, Math.max(0, relevance)));
  }
  if (scores.size < Math.ceil(candidateCount * RERANK_MIN_SCORED_RATIO)) {
    return null;
  }
  return scores;
}

/**
 * 用重排分替换融合分：按重排分降序（同分依次比较融合分、关键词分、向量分、
 * 块序号与 chunkId），过滤掉低于重排阈值的候选并截断 TopK。
 */
export function applyRerankScores<T extends RankableCandidate>(
  pool: readonly RankedCandidate<T>[],
  scoresByChunkId: ReadonlyMap<string, number>,
  options: { topK: number; threshold: number; rerankWeight?: number },
): RankedCandidate<T>[] {
  const threshold = Number.isFinite(options.threshold) ? options.threshold : 0;
  const weight =
    typeof options.rerankWeight === 'number' && Number.isFinite(options.rerankWeight)
      ? Math.min(1, Math.max(0, options.rerankWeight))
      : 1;
  const rescored = pool.flatMap((item) => {
    const rerankScore = scoresByChunkId.get(item.candidate.chunkId);
    if (rerankScore === undefined || !Number.isFinite(rerankScore)) {
      return [];
    }
    const blendedScore = weight * rerankScore + (1 - weight) * item.score;
    return [{ item, fusedScore: item.score, rerankScore, blendedScore }];
  });
  return rescored
    .filter((entry) => entry.rerankScore >= threshold)
    .sort((left, right) => {
      if (right.blendedScore !== left.blendedScore) {
        return right.blendedScore - left.blendedScore;
      }
      if (right.rerankScore !== left.rerankScore) {
        return right.rerankScore - left.rerankScore;
      }
      if (right.fusedScore !== left.fusedScore) {
        return right.fusedScore - left.fusedScore;
      }
      if (right.item.keywordScore !== left.item.keywordScore) {
        return right.item.keywordScore - left.item.keywordScore;
      }
      if (right.item.vectorScore !== left.item.vectorScore) {
        return right.item.vectorScore - left.item.vectorScore;
      }
      if (left.item.candidate.chunkIndex !== right.item.candidate.chunkIndex) {
        return left.item.candidate.chunkIndex - right.item.candidate.chunkIndex;
      }
      return left.item.candidate.chunkId.localeCompare(right.item.candidate.chunkId);
    })
    .slice(0, Math.max(0, options.topK))
    .map((entry) => ({ ...entry.item, score: entry.blendedScore }));
}

export interface RerankSelection<T extends RankableCandidate> {
  ranked: RankedCandidate<T>[];
  applied: boolean;
  /** 本次实际生效的过滤阈值：重排生效时是重排阈值，否则是融合阈值。 */
  threshold: number;
  fallbackReason: RerankFallbackReason | null;
}

/**
 * 合并重排结果与融合分回落：重排生效时按重排分过滤并排序；重排未尝试/超时/失败时
 * 原样返回调用方预计算好的融合分排序，阈值也保持融合阈值，保证失败时行为与未启用一致。
 */
export function selectRankedWithRerank<T extends RankableCandidate>(input: {
  pool: readonly RankedCandidate<T>[];
  outcome: RerankOutcome | null;
  topK: number;
  fusionThreshold: number;
  rerankThreshold: number;
  /** 重排分与融合分混合权重（0–1，1 表示只用重排分）；缺省 1。 */
  rerankWeight?: number;
  fallbackRanked: readonly RankedCandidate<T>[];
}): RerankSelection<T> {
  if (input.outcome?.applied && input.outcome.scores) {
    return {
      ranked: applyRerankScores(input.pool, input.outcome.scores, {
        topK: input.topK,
        threshold: input.rerankThreshold,
        ...(input.rerankWeight !== undefined ? { rerankWeight: input.rerankWeight } : {}),
      }),
      applied: true,
      threshold: input.rerankThreshold,
      fallbackReason: null,
    };
  }
  return {
    ranked: [...input.fallbackRanked],
    applied: false,
    threshold: input.fusionThreshold,
    fallbackReason: input.outcome?.reason ?? null,
  };
}

function cancelledRetrievalError(): AppError {
  return new AppError({
    code: 'MODEL_UNAVAILABLE',
    message: '检索已取消',
    status: 503,
    details: { retryable: false, cancelled: true },
  });
}

function isUnavailableError(error: unknown): boolean {
  return (
    error instanceof AppError &&
    (error.code === 'MODEL_NOT_CONFIGURED' ||
      error.code === 'MODEL_CONFIG_INVALID' ||
      error.code === 'MODEL_CREDENTIAL_UNAVAILABLE')
  );
}

async function recordRerankUsage(input: {
  userId: string;
  model: ResolvedModelConfig;
  status: 'success' | 'failed';
  promptTokens: number;
  latencyMs: number;
  requestId?: string;
}): Promise<void> {
  try {
    await recordUsageEvent({
      userId: input.userId,
      providerKey: input.model.provider_key,
      modelName: input.model.model_name,
      operation: 'chat',
      status: input.status,
      promptTokens: input.promptTokens,
      completionTokens: 0,
      reasoningTokens: 0,
      latencyMs: input.latencyMs,
      requestId: input.requestId ?? null,
    });
  } catch {
    // 用量记账尽力而为，不影响检索结果。
  }
}

function readPromptTokens(payload: unknown): number {
  if (!isRecord(payload) || !isRecord(payload.usage)) {
    return 0;
  }
  const usage = payload.usage;
  const raw = usage.total_tokens ?? usage.prompt_tokens;
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : 0;
}

/**
 * 调用 rerank 模型服务对候选池精排。
 *
 * 超时、上游失败、模型不可用或响应无效时一律返回 `applied: false` 与原因，不抛错
 * （调用方回落到融合分）；只有调用方主动取消（signal 已中止）才继续抛取消错误。
 */
export async function rerankCandidates(input: {
  userId: string;
  query: string;
  candidates: readonly RerankCandidateInput[];
  timeoutMs: number;
  rerankModelId?: string | null;
  /** 调用方已解析的 rerank 模型；提供时跳过再次解析。 */
  model?: ResolvedModelConfig | null;
  requestId?: string;
  signal?: AbortSignal;
}): Promise<RerankOutcome> {
  const startedAt = performance.now();
  const latency = () => Math.max(0, Math.round(performance.now() - startedAt));
  if (input.candidates.length === 0) {
    return { applied: false, scores: null, reason: null, latencyMs: 0 };
  }
  if (input.signal?.aborted) {
    throw cancelledRetrievalError();
  }

  let model: ResolvedModelConfig | null;
  try {
    model =
      input.model !== undefined
        ? input.model
        : await resolveRerankModel(input.userId, input.rerankModelId ?? null);
  } catch (error) {
    return {
      applied: false,
      scores: null,
      reason: isUnavailableError(error) ? 'unavailable' : 'error',
      latencyMs: latency(),
    };
  }
  if (!model) {
    return { applied: false, scores: null, reason: 'unavailable', latencyMs: latency() };
  }

  const timeoutMs = Math.max(1, Math.round(input.timeoutMs));
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onParentAbort = () => controller.abort();
  input.signal?.addEventListener('abort', onParentAbort, { once: true });

  let reason: RerankFallbackReason | null = null;
  let parsedScores: Map<number, number> | null = null;
  let promptTokens = 0;
  try {
    const endpoint = `${model.base_url.replace(/\/+$/, '')}/rerank`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...model.custom_headers,
        Authorization: `Bearer ${model.api_key}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model: model.model_name,
        query: input.query,
        documents: input.candidates.map((candidate) => compactExcerpt(candidate.text)),
        top_n: input.candidates.length,
      }),
      redirect: 'manual',
      signal: controller.signal,
    });
    if (!response.ok) {
      reason = 'error';
    } else {
      let payload: unknown = null;
      try {
        payload = (await response.json()) as unknown;
      } catch {
        payload = null;
      }
      promptTokens = readPromptTokens(payload);
      parsedScores = parseRerankApiResults(payload, input.candidates.length);
      if (!parsedScores) {
        reason = 'invalid_response';
      }
    }
  } catch (error) {
    if (input.signal?.aborted) {
      throw cancelledRetrievalError();
    }
    if (timedOut) {
      reason = 'timeout';
    } else {
      reason = error instanceof AppError && isUnavailableError(error) ? 'unavailable' : 'error';
    }
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', onParentAbort);
    if (!controller.signal.aborted) {
      controller.abort();
    }
  }

  if (input.signal?.aborted) {
    throw cancelledRetrievalError();
  }

  if (reason || !parsedScores) {
    await recordRerankUsage({
      userId: input.userId,
      model,
      status: 'failed',
      promptTokens,
      latencyMs: latency(),
      requestId: input.requestId,
    });
    return {
      applied: false,
      scores: null,
      reason: reason ?? 'invalid_response',
      latencyMs: latency(),
    };
  }

  const scores = new Map<string, number>();
  for (const [index, score] of parsedScores) {
    const candidate = input.candidates[index];
    if (candidate) {
      scores.set(candidate.chunkId, score);
    }
  }
  await recordRerankUsage({
    userId: input.userId,
    model,
    status: 'success',
    promptTokens,
    latencyMs: latency(),
    requestId: input.requestId,
  });
  return { applied: true, scores, reason: null, latencyMs: latency() };
}
