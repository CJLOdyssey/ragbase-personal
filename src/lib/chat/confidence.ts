import { findDanglingCitationIndexes } from './grounding';
import type { AnswerType } from './miss_gate';

/**
 * 回答置信度（GB/Z 253—2026 7.4.2 b）。
 *
 * 只依赖可解释、确定性的本地信号，不额外调用模型：
 * - 证据强度：前 3 条引用的相似度与质量分加权均值（0–1）；
 * - 引用接地：正文中出现至少一个有效引用编号记 1，未标注引用记 0.85；
 * - 置信度 = 证据强度 × 接地系数。
 *
 * 直答 / 无命中没有引用依据，返回 level='none'；低置信度（< 0.60）给出固定
 * 用户可见提示，由对话链路追加到正文并随 run 持久化，不静默当正常答案。
 */
export type AnswerConfidenceLevel = 'high' | 'medium' | 'low' | 'none';

export type AnswerConfidenceReason =
  'not_applicable' | 'strong_evidence' | 'moderate_evidence' | 'weak_evidence';

export interface AnswerConfidence {
  level: AnswerConfidenceLevel;
  score: number | null;
  reason: AnswerConfidenceReason;
  /** 低置信度时的用户可见提示；其余情况为 null。 */
  notice: string | null;
}

export const LOW_CONFIDENCE_NOTICE =
  '提示：本次回答的引用支撑较弱（置信度：低），请核对引用资料原文。';

const CITATION_MARKER = /\[(\d{1,2})\]/g;

export interface ConfidenceCitationInput {
  similarity: number;
  quality_score?: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(1, Math.max(0, value));
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** 统计正文中实际出现、且落在引用范围内的不同引用编号数量。 */
export function countValidCitationMarkers(answer: string, citationCount: number): number {
  const valid = new Set<number>();
  for (const match of answer.matchAll(CITATION_MARKER)) {
    const index = Number(match[1]);
    if (Number.isInteger(index) && index >= 1 && index <= citationCount) {
      valid.add(index);
    }
  }
  return valid.size;
}

export function computeAnswerConfidence(input: {
  answerType: AnswerType;
  answer: string;
  citations: readonly ConfidenceCitationInput[];
}): AnswerConfidence {
  if (input.answerType !== 'rag' || input.citations.length === 0) {
    return { level: 'none', score: null, reason: 'not_applicable', notice: null };
  }
  const top = input.citations.slice(0, 3).map((citation) => {
    const similarity = clamp01(citation.similarity);
    const quality =
      typeof citation.quality_score === 'number' && Number.isFinite(citation.quality_score)
        ? clamp01(citation.quality_score)
        : similarity;
    return 0.75 * similarity + 0.25 * quality;
  });
  const evidence = top.reduce((sum, value) => sum + value, 0) / top.length;
  const grounded = countValidCitationMarkers(input.answer, input.citations.length) > 0 ? 1 : 0.85;
  const score = round3(clamp01(evidence * grounded));
  if (score >= 0.8) {
    return { level: 'high', score, reason: 'strong_evidence', notice: null };
  }
  if (score >= 0.6) {
    return { level: 'medium', score, reason: 'moderate_evidence', notice: null };
  }
  return { level: 'low', score, reason: 'weak_evidence', notice: LOW_CONFIDENCE_NOTICE };
}

/** 容忍历史 run 或异常 JSON：只接受字段合法的置信度快照。 */
export function parseStoredConfidence(raw: unknown): AnswerConfidence | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const level = record.level;
  if (level !== 'high' && level !== 'medium' && level !== 'low' && level !== 'none') {
    return null;
  }
  const reason = record.reason;
  if (
    reason !== 'not_applicable' &&
    reason !== 'strong_evidence' &&
    reason !== 'moderate_evidence' &&
    reason !== 'weak_evidence'
  ) {
    return null;
  }
  const score =
    typeof record.score === 'number' && Number.isFinite(record.score)
      ? clamp01(record.score)
      : null;
  const notice = typeof record.notice === 'string' ? record.notice : null;
  return { level, score, reason, notice };
}

/** 正文中出现越界引用编号时会被清理；置信度统计只认范围内的有效引用。 */
export function hasDanglingOnlyCitations(answer: string, citationCount: number): boolean {
  return (
    countValidCitationMarkers(answer, citationCount) === 0 &&
    findDanglingCitationIndexes(answer, citationCount).length > 0
  );
}
