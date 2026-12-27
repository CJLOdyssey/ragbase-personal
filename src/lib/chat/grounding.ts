/**
 * 回答期的引用接地校验。
 *
 * 检索侧已经保证 citations 是真实分块，但模型仍可能在正文里写出不存在的编号
 * （例如只给了 2 条资料却标注 [5]）。这类编号会渲染成可点击引用，点开却是空的，
 * 属于用户可见的资料失真，必须在落库前清掉。
 */

const CITATION_MARKER = /\[(\d{1,2})\]/g;

/** 找出正文中超出实际资料范围的引用编号（去重升序）。 */
export function findDanglingCitationIndexes(
  answer: string,
  citationCount: number,
): number[] {
  const found = new Set<number>();
  for (const match of answer.matchAll(CITATION_MARKER)) {
    const index = Number(match[1]);
    if (Number.isInteger(index) && index > citationCount) {
      found.add(index);
    }
  }
  return [...found].sort((left, right) => left - right);
}

/**
 * 删除正文中越界的引用标记。
 *
 * 只处理真正越界的编号：合法编号原样保留，`[0]` 也不动（它不是有效引用，
 * 但可能出现在“数组下标”这类正文语境里，不能误删）。
 */
export function stripDanglingCitationMarkers(answer: string, citationCount: number): string {
  const dangling = new Set(findDanglingCitationIndexes(answer, citationCount));
  if (dangling.size === 0) {
    return answer;
  }
  return answer
    .replace(CITATION_MARKER, (raw, digits: string) =>
      dangling.has(Number(digits)) ? '' : raw,
    )
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([，。；：！？])/g, '$1');
}
