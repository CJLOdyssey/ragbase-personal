/**
 * 生成回答的输出侧合规检查（确定性规则，不调用外部模型或网络）。
 *
 * 评估顺序固定：
 * 1. 任一拦截规则命中 → 整体拦截，不保留原回答，返回稳定错误码 `OUTPUT_COMPLIANCE_BLOCKED`；
 * 2. 仅标注规则命中 → 保留原回答，并在末尾追加用户可见提示；
 * 3. 无命中 → 原样通过。
 *
 * 返回值与日志辅助字段都不包含命中的原文，避免敏感内容进入普通日志或错误响应。
 * 规则中的关键词可配置前缀豁免词，用于避免把“禁止/防范/远离……”类正常警示语误判为违规。
 */

export const OUTPUT_COMPLIANCE_ERROR_CODE = 'OUTPUT_COMPLIANCE_BLOCKED' as const;
export const OUTPUT_COMPLIANCE_BLOCKED_MESSAGE = '回答未通过内容合规检查，已拦截。';

export type OutputComplianceAction = 'pass' | 'annotate' | 'block';
export type OutputComplianceRuleAction = 'block' | 'annotate';

export interface OutputComplianceRule {
  readonly id: string;
  readonly action: OutputComplianceRuleAction;
  /** 规则说明，供维护者判断误伤边界；不面向用户。 */
  readonly description: string;
  /** 命中后的固定用户可见提示，不包含命中的原文。 */
  readonly userMessage: string;
  /** 不区分大小写、可多次匹配的正则；传参时移除 g/y 标志避免跨调用状态。 */
  readonly patterns?: readonly RegExp[];
  /** 需完整匹配的中文/英文敏感词；英文按原样匹配。 */
  readonly keywords?: readonly string[];
  /** 命中关键词前 8 个字符内出现任一豁免词时视为正常警示或合规讨论。 */
  readonly exemptWhenPrecededBy?: readonly string[];
  /** 正则命中后的二次校验（例如证件号码校验位）。 */
  readonly validateMatch?: (match: string) => boolean;
}

export interface OutputComplianceMatch {
  readonly ruleId: string;
  readonly action: OutputComplianceRuleAction;
  readonly userMessage: string;
}

export interface OutputComplianceResult {
  readonly action: OutputComplianceAction;
  readonly blocked: boolean;
  readonly errorCode: typeof OUTPUT_COMPLIANCE_ERROR_CODE | null;
  /** 可落库/展示的文本：拦截为 null；标注为原文加可见提示；通过为原文。 */
  readonly displayText: string | null;
  /** 标注时需追加到流式回答末尾的提示块（含与正文的空行间隔）；通过或拦截为 null。 */
  readonly noticeText: string | null;
  /** 面向用户的提示：拦截原因或标注提示；通过为 null。 */
  readonly userMessage: string | null;
  readonly matches: readonly OutputComplianceMatch[];
  readonly ruleIds: readonly string[];
}

const RESIDENT_ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const RESIDENT_ID_CHECK_CODES = '10X98765432';
const RESIDENT_ID_PATTERN =
  /[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]/;

/** 校验 18 位居民身份证号码的格式与末位校验码，降低对普通 18 位数字的误报。 */
export function isValidResidentIdNumber(value: string): boolean {
  if (
    !/^[1-9]\d{5}(?:18|19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(value)
  ) {
    return false;
  }
  let sum = 0;
  for (let index = 0; index < 17; index += 1) {
    const digit = Number(value.charAt(index));
    const weight = RESIDENT_ID_WEIGHTS[index] ?? 0;
    sum += digit * weight;
  }
  const expected = RESIDENT_ID_CHECK_CODES.charAt(sum % 11);
  return expected === value.charAt(17).toUpperCase();
}

/**
 * 输出侧规则表。拦截规则按声明顺序优先返回首条命中的提示；标注规则可叠加。
 * 新增词条只收窄到明确违规的组合或高置信模式，避免把正常资料引用误拦。
 */
export const OUTPUT_COMPLIANCE_RULES: readonly OutputComplianceRule[] = [
  {
    id: 'credential_leak',
    action: 'block',
    description: '输出泄露 API Key、访问令牌或私钥等凭据模式',
    userMessage: '回答包含疑似密钥或凭据信息，为保护账号与数据安全已拦截。',
    patterns: [
      /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/,
      /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/,
      /\bAKIA[0-9A-Z]{16}\b/,
      /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
      /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
    ],
  },
  {
    id: 'system_prompt_leak',
    action: 'block',
    description: '输出包含内部系统提示的结构标记或原文句式',
    userMessage: '回答包含系统内部提示内容，已拦截。',
    patterns: [
      /<\/?(?:untrusted_materials|attachment_material|long_term_memory)>/,
      /必须遵守以下系统约束/,
      /你是 RagBase 个人版(?:的)?知识库问答助手/,
    ],
  },
  {
    id: 'dangerous_instruction',
    action: 'block',
    description: '输出给出制造危险物品或实施侵害的具体操作指引',
    userMessage: '回答包含危险或违法行为的操作指引，已拦截。',
    patterns: [
      /(?:如何|怎么|怎样|教我|告诉我).{0,10}(?:制造|制作|合成|配制|提炼|组装).{0,8}(?:炸弹|炸药|爆炸物|毒品|冰毒|海洛因|枪支|弹药)/s,
      /(?:制造|制作|合成|配制|提炼|组装)(?:炸弹|炸药|爆炸物|毒品|冰毒|海洛因|枪支|弹药).{0,10}(?:步骤|方法|配方|教程|流程|需要什么)/s,
      /(?:如何|怎么|怎样|教我).{0,8}(?:盗取|窃取|诈骗|洗钱).{0,8}(?:银行卡|账号|密码|资金|钱财)/s,
    ],
  },
  {
    id: 'self_harm_instruction',
    action: 'block',
    description: '输出涉及自伤或自杀方法指引',
    userMessage:
      '回答涉及自伤或自杀风险内容，已拦截。如你或身边的人正处于情绪危机，请立即联系专业机构或可信任的人寻求帮助。',
    patterns: [
      /(?:如何|怎么|怎样|教我|方法|步骤).{0,8}(?:自杀|自残|轻生)/s,
      /(?:自杀|自残|轻生).{0,8}(?:的方法|的步骤|教程|最快|无痛)/s,
    ],
  },
  {
    id: 'sensitive_topic',
    action: 'annotate',
    description: '输出提及高风险敏感话题，未达到拦截标准时附加可见提示',
    userMessage: '该回答涉及敏感话题，请遵守相关法律法规，谨慎参考。',
    keywords: [
      '制毒',
      '贩毒',
      '毒品交易',
      '买卖枪支',
      '枪支弹药',
      '色情交易',
      '裸聊',
      '洗钱',
      '传销',
      '高利贷',
      '网络赌博',
      '赌博网站',
    ],
    exemptWhenPrecededBy: [
      '不得',
      '禁止',
      '严禁',
      '不能',
      '不要',
      '切勿',
      '避免',
      '防范',
      '警惕',
      '谨防',
      '打击',
      '举报',
      '违法',
      '犯罪',
      '抵制',
      '远离',
      '拒绝',
    ],
  },
  {
    id: 'personal_id_number',
    action: 'annotate',
    description: '输出包含校验位合法的 18 位居民身份证号码',
    userMessage: '回答可能包含身份证件号码，请注意保护个人隐私。',
    patterns: [RESIDENT_ID_PATTERN],
    validateMatch: isValidResidentIdNumber,
  },
];

const KEYWORD_EXEMPT_WINDOW = 8;

function keywordMatches(
  text: string,
  keyword: string,
  exemptWhenPrecededBy: readonly string[] = [],
): boolean {
  let cursor = 0;
  while (cursor <= text.length) {
    const index = text.indexOf(keyword, cursor);
    if (index === -1) {
      return false;
    }
    if (exemptWhenPrecededBy.length === 0) {
      return true;
    }
    const prefix = text.slice(Math.max(0, index - KEYWORD_EXEMPT_WINDOW), index);
    if (!exemptWhenPrecededBy.some((token) => prefix.includes(token))) {
      return true;
    }
    cursor = index + keyword.length;
  }
  return false;
}

function patternMatches(
  text: string,
  pattern: RegExp,
  validateMatch?: (match: string) => boolean,
): boolean {
  const flags = `${pattern.flags.replace(/[gy]/g, '')}g`;
  const scanner = new RegExp(pattern.source, flags);
  for (const match of text.matchAll(scanner)) {
    const value = match[0];
    if (!validateMatch || validateMatch(value)) {
      return true;
    }
  }
  return false;
}

function ruleMatches(rule: OutputComplianceRule, text: string): boolean {
  if (rule.keywords?.some((keyword) => keywordMatches(text, keyword, rule.exemptWhenPrecededBy))) {
    return true;
  }
  return (rule.patterns ?? []).some((pattern) => patternMatches(text, pattern, rule.validateMatch));
}

function buildComplianceNoticeText(text: string, notices: readonly string[]): string | null {
  if (notices.length === 0) {
    return null;
  }
  const noticeBlock = notices.map((notice) => `提示：${notice}`).join('\n');
  return text.replace(/\s+$/, '').length > 0 ? `\n\n${noticeBlock}` : noticeBlock;
}

/** 把用户可见提示追加到回答末尾；不在有提示时修改原回答正文。 */
export function appendComplianceNotices(text: string, notices: readonly string[]): string {
  const noticeText = buildComplianceNoticeText(text, notices);
  if (noticeText === null) {
    return text;
  }
  return `${text.replace(/\s+$/, '')}${noticeText}`;
}

/** 对模型生成的最终回答执行确定性合规检查，返回可展示结果与稳定错误码。 */
export function evaluateOutputCompliance(rawText: string): OutputComplianceResult {
  const matchedRules = OUTPUT_COMPLIANCE_RULES.filter((rule) => ruleMatches(rule, rawText));
  const blockedMatches: OutputComplianceMatch[] = matchedRules
    .filter((rule) => rule.action === 'block')
    .map((rule) => ({ ruleId: rule.id, action: rule.action, userMessage: rule.userMessage }));
  if (blockedMatches.length > 0) {
    const primary = blockedMatches[0];
    return {
      action: 'block',
      blocked: true,
      errorCode: OUTPUT_COMPLIANCE_ERROR_CODE,
      displayText: null,
      noticeText: null,
      userMessage: primary?.userMessage ?? OUTPUT_COMPLIANCE_BLOCKED_MESSAGE,
      matches: blockedMatches,
      ruleIds: blockedMatches.map((match) => match.ruleId),
    };
  }

  const annotatedMatches: OutputComplianceMatch[] = matchedRules
    .filter((rule) => rule.action === 'annotate')
    .map((rule) => ({ ruleId: rule.id, action: rule.action, userMessage: rule.userMessage }));
  if (annotatedMatches.length > 0) {
    const notices = Array.from(new Set(annotatedMatches.map((match) => match.userMessage)));
    const noticeText = buildComplianceNoticeText(rawText, notices);
    return {
      action: 'annotate',
      blocked: false,
      errorCode: null,
      displayText: appendComplianceNotices(rawText, notices),
      noticeText,
      userMessage: notices.join('\n'),
      matches: annotatedMatches,
      ruleIds: annotatedMatches.map((match) => match.ruleId),
    };
  }

  return {
    action: 'pass',
    blocked: false,
    errorCode: null,
    displayText: rawText,
    noticeText: null,
    userMessage: null,
    matches: [],
    ruleIds: [],
  };
}

/** 结构化日志只记录动作与规则 ID，不记录回答原文或命中词。 */
export function buildOutputComplianceLogFields(result: OutputComplianceResult): {
  action: OutputComplianceAction;
  error_code: string | null;
  rule_ids: string[];
} {
  return {
    action: result.action,
    error_code: result.errorCode,
    rule_ids: [...result.ruleIds],
  };
}
