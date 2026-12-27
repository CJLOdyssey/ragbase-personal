export interface ParsedTokens {
  lightCount: number;
  darkCount: number;
  tokens: Record<string, { light: string | null; dark: string | null }>;
}

export function parseTokens(cssText: string): ParsedTokens;
