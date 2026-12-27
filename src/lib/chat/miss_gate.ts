/**
 * 回答类型的唯一判定入口。
 *
 * 检索层只能表达“命中 / 未命中”，但一次提问实际有三种结局：
 * - `rag`：有知识库范围且命中了分块，回答带引用；
 * - `direct`：本次回答不需要知识库依据（未选库、只挂附件、或附件已提供材料），
 *   由模型通用能力作答；
 * - `no_hit`：用户明确要求依据知识库回答，但库里确实没有相关内容。
 *
 * 把 `direct` 混进 `no_hit` 会同时造成两个可见问题：界面误报“未命中”，
 * 命中率统计被无范围的对话污染。
 */
export type AnswerType = 'rag' | 'direct' | 'no_hit';

export interface MissGateInput {
  /** 本次 run 是否带有检索范围（知识库或附件）。 */
  hasScope: boolean;
  answerType: AnswerType;
  /** 实际可引用的分块数量。 */
  citationCount: number;
  /** 本次挂载的附件文档数量；附件内容会直接注入提示词，属于已有材料。 */
  attachmentCount: number;
}

/**
 * 返回 true 表示本次必须拒答（写入 FALLBACK_NO_HIT_ANSWER 且不调用模型）。
 * 没有检索范围、或已有附件材料时永远返回 false。
 */
export function shouldRefuseOnMiss(input: MissGateInput): boolean {
  if (!input.hasScope) {
    return false;
  }
  if (input.answerType !== 'no_hit') {
    return false;
  }
  if (input.citationCount > 0) {
    return false;
  }
  if (input.attachmentCount > 0) {
    return false;
  }
  return true;
}

/**
 * 由检索结果与范围推导回答类型。
 *
 * 只有“用户选了知识库、库里没有命中、且没有附件材料”才是真正的未命中。
 * 其余没有引用的回答都归为 direct。
 */
export function resolveAnswerType(input: {
  kbCount: number;
  /** 检索层给出的原始结论。 */
  retrievalAnswerType: 'rag' | 'no_hit';
  citationCount: number;
  attachmentCount: number;
}): AnswerType {
  if (input.retrievalAnswerType === 'rag' && input.citationCount > 0) {
    return 'rag';
  }
  if (input.kbCount > 0 && input.attachmentCount === 0) {
    return 'no_hit';
  }
  return 'direct';
}

/** 数据库中 answer_type 为字符串列，读回时必须收敛到已知三态。 */
export function normalizeAnswerType(value: string | null | undefined): AnswerType {
  if (value === 'no_hit') {
    return 'no_hit';
  }
  if (value === 'direct') {
    return 'direct';
  }
  return 'rag';
}

/** 从 run 的 kbIds 与 attachmentDocumentIds 推导是否具备检索范围。 */
export function hasRetrievalScope(
  kbIds: readonly string[],
  attachmentDocumentIds: readonly string[],
): boolean {
  return kbIds.length > 0 || attachmentDocumentIds.length > 0;
}
