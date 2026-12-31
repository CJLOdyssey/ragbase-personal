import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 旧功能术语守卫（T135）。
 *
 * 目的：长期记忆、默认模型绑定/备用模型、旧设置页、旧站点配置字段、全量备份、
 * 全局资料页已从功能体系移除（见 docs/product/functional_system.md §9）。
 * 活跃文档仍可保留历史记录与清理说明，但命中旧术语的行必须处于
 * 「已移除 / 已删除 / 已下线 / 不再 / 历史 / 旧实现 / 旧版 / 废弃 / 已被取代」标注上下文中：
 * 1. 命中行本身带标注；或
 * 2. 命中行所在段落（连续的普通正文/列表行）内任一行带标注；或
 * 3. 命中行所属章节（标题及其下层小节）带标注：标题本身带标注，或标题后前两行非空正文带标注。
 *
 * 例外清单：当前为空。新增例外必须同时在 output/b35a/guard_hits_exceptions.md 记录原因，
 * 不允许用宽泛豁免掩盖新的「旧能力当前化」描述。
 */

const ROOT = process.cwd();

/** 活跃文档：T135 收口的 4 份正式正文 + 决策记录。 */
const ACTIVE_DOCS = [
  'docs/api/api.md',
  'docs/data/data.md',
  'docs/platform/architecture.md',
  'docs/platform/delivery.md',
  'docs/engineering/decisions.md',
];

const LEGACY_TERMS: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: '长期记忆', pattern: /长期记忆/ },
  {
    label: '长期记忆接口/表',
    pattern:
      /\/memories\b|\/memories\/|memory-settings|memory_settings|memory_refs|MEMORY_NOT_FOUND|MEMORY_LIMIT_EXCEEDED|QUOTA_MAX_MEMORIES|chat\.memory_injected|<long_term_memory>|\bmemories\b/,
  },
  {
    label: '默认模型绑定/备用模型',
    pattern:
      /model-bindings|model_bindings|默认绑定|默认模型绑定|账户级默认|账户级绑定|fallback_chat|AI_FALLBACK|备用模型|备用对话|降级备用|resolveBoundModel|resolveChatBinding|model\.bindings_update|active_binding_keys|binding\/fallback/,
  },
  {
    label: '旧设置页/旧全局资料页',
    pattern:
      /\/settings\/memory|\/settings\/ai\b|\/settings\/local-models|\/settings\/trash|\/knowledge-items|全局资料(?:独立页|页|列表)/,
  },
  {
    label: '旧站点配置字段',
    pattern:
      /announcement|privacy_policy_url|terms_url|logo_url|favicon_url|全站公告|站点公告|公告条|公告展示|公告纯文本|公告输入|公告校验|公告字段|协议 URL|隐私政策地址|用户协议地址|协议地址/,
  },
  {
    label: '旧全量备份',
    pattern:
      /全量备份|ragbase:backup:v1|ragbase-backup.*v1|旧版 v1|v1 全量|导出 payload 仅包含未删除知识库/,
  },
];

const ANNOTATION_PATTERN =
  /(已移除|已删除|已下线|已被[^。；\n]{0,12}取代|不再|历史|旧实现|旧版|废弃)/;

interface InvalidHit {
  file: string;
  line: number;
  terms: string[];
  text: string;
}

function readLines(file: string): string[] {
  return readFileSync(join(ROOT, file), 'utf8').split('\n');
}

/** 计算每行所在的最内层章节是否已标注历史口径。 */
function buildSectionAnnotations(lines: string[]): boolean[] {
  const headings: Array<{
    i: number;
    level: number;
    self: boolean;
    effective: boolean;
    end: number;
  }> = [];
  lines.forEach((line, i) => {
    const match = /^(#{1,6})\s+(.+)$/.exec(line);
    if (match?.[1] && match[2])
      headings.push({
        i,
        level: match[1].length,
        self: false,
        effective: false,
        end: lines.length,
      });
  });
  headings.forEach((heading, idx) => {
    for (let j = idx + 1; j < headings.length; j += 1) {
      const next = headings[j];
      if (next && next.level <= heading.level) {
        heading.end = next.i;
        break;
      }
    }
    const followLines: string[] = [];
    for (let k = heading.i + 1; k < heading.end && followLines.length < 2; k += 1) {
      const candidate = lines[k] ?? '';
      const text = candidate.trim();
      if (!text || /^#{1,6}\s+/.test(text)) continue;
      followLines.push(candidate);
    }
    heading.self =
      ANNOTATION_PATTERN.test(lines[heading.i] ?? '') ||
      followLines.some((line) => ANNOTATION_PATTERN.test(line));
  });
  headings.forEach((heading, idx) => {
    let parent: (typeof headings)[number] | undefined;
    for (let j = idx - 1; j >= 0; j -= 1) {
      const candidate = headings[j];
      if (candidate && candidate.level < heading.level && candidate.end > heading.i) {
        parent = candidate;
        break;
      }
    }
    heading.effective = heading.self || Boolean(parent?.effective);
  });
  return lines.map((_, i) => {
    let innermost: (typeof headings)[number] | undefined;
    for (const heading of headings) {
      if (heading.i <= i && i < heading.end && (!innermost || heading.level > innermost.level)) {
        innermost = heading;
      }
    }
    return Boolean(innermost?.effective);
  });
}

/** 普通段落/列表块内任一行带标注即视为整块历史说明；表格按单行判断。 */
function buildBlockAnnotations(lines: string[]): boolean[] {
  const marks = lines.map(() => false);
  for (let i = 0; i < lines.length; i += 1) {
    const current = lines[i] ?? '';
    if (!current.trim()) continue;
    if (current.startsWith('|') || /^#{1,6}\s+/.test(current)) {
      marks[i] = ANNOTATION_PATTERN.test(current);
      continue;
    }
    let j = i;
    for (;;) {
      const candidate = lines[j];
      if (
        !candidate ||
        !candidate.trim() ||
        candidate.startsWith('|') ||
        /^#{1,6}\s+/.test(candidate)
      ) {
        break;
      }
      j += 1;
    }
    const blockMarked = lines.slice(i, j).some((line) => ANNOTATION_PATTERN.test(line));
    for (let k = i; k < j; k += 1) marks[k] = blockMarked;
    i = j - 1;
  }
  return marks;
}

describe('docs legacy terms guard', () => {
  it('把已移除的旧能力术语限制在已标注历史口径的上下文中', () => {
    const invalidHits: InvalidHit[] = [];
    for (const file of ACTIVE_DOCS) {
      const lines = readLines(file);
      const sectionAnnotated = buildSectionAnnotations(lines);
      const blockAnnotated = buildBlockAnnotations(lines);
      lines.forEach((line, i) => {
        const terms = LEGACY_TERMS.filter(({ pattern }) => pattern.test(line)).map(
          ({ label }) => label,
        );
        if (!terms.length) return;
        const annotated =
          ANNOTATION_PATTERN.test(line) ||
          Boolean(sectionAnnotated[i]) ||
          Boolean(blockAnnotated[i]);
        if (!annotated) {
          invalidHits.push({ file, line: i + 1, terms, text: line.trim().slice(0, 160) });
        }
      });
    }
    expect(
      invalidHits,
      `发现未标注为已移除/历史的旧功能术语：\n${invalidHits
        .map((hit) => `${hit.file}:${hit.line} [${hit.terms.join('+')}] ${hit.text}`)
        .join('\n')}`,
    ).toEqual([]);
  });
});
