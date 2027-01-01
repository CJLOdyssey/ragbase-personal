/** 分块卡片计数展示：字符数按 Unicode 码点统计，token 仅在服务端返回真实值后显示。 */

export interface ChunkTokenCountCarrier {
  token_count?: unknown;
}

/** 统计分块正文字符数（Unicode 码点，避免代理对按两个 UTF-16 单元误计）。 */
export function countChunkCharacters(text: string): number {
  return Array.from(text ?? '').length;
}

/** 规范化服务端真实 token_count；缺失或非法值一律视为不可展示。 */
export function normalizeChunkTokenCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/** 卡片左下字符数文案：「N 字」。 */
export function formatChunkCharCount(text: string): string {
  return `${countChunkCharacters(text)} 字`;
}

/** 仅有真实 token_count 时返回 token 文案。 */
export function formatChunkTokenCount(value: unknown): string | null {
  const count = normalizeChunkTokenCount(value);
  return count === null ? null : `${count} tokens`;
}
