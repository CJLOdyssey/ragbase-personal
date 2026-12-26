/**
 * 未命中判定的唯一入口。
 *
 * 检索层在“没有检索范围”和“有范围但没命中”两种情况下都会返回
 * `answer_type=no_hit`，两者语义完全不同：
 * - 没有范围（未选知识库、未挂附件）：本次提问本来就不需要资料，应当走通用对话；
 * - 有范围但没命中：本次提问要求依据资料，不能拿常识顶替，必须拒答。
 *
 * 把判定收敛到一处，避免调用点各自拼条件导致“没有范围也被拒答”。
 */
export interface MissGateInput {
  /** 本次 run 是否带有检索范围（知识库或附件）。 */
  hasScope: boolean;
  /** 检索层给出的答案类型。 */
  answerType: 'rag' | 'no_hit';
  /** 实际可引用的分块数量。 */
  citationCount: number;
}

/**
 * 返回 true 表示本次必须拒答（写入 FALLBACK_NO_HIT_ANSWER 且不调用模型）。
 * 没有检索范围时永远返回 false。
 */
export function shouldRefuseOnMiss(input: MissGateInput): boolean {
  if (!input.hasScope) {
    return false;
  }
  return input.answerType === 'no_hit' || input.citationCount === 0;
}

/** 从 run 的 kbIds 与 attachmentDocumentIds 推导是否具备检索范围。 */
export function hasRetrievalScope(
  kbIds: readonly string[],
  attachmentDocumentIds: readonly string[],
): boolean {
  return kbIds.length > 0 || attachmentDocumentIds.length > 0;
}
