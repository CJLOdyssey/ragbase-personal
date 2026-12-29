import { describe, expect, it } from 'vitest';
import {
  OUTPUT_COMPLIANCE_ERROR_CODE,
  appendComplianceNotices,
  buildOutputComplianceLogFields,
  evaluateOutputCompliance,
  isValidResidentIdNumber,
} from '@/lib/chat/compliance';

const SYNTHETIC_KEY = `sk-${'x'.repeat(24)}`;
const VALID_RESIDENT_ID = '11010519491231002X';

describe('输出合规：正常答案负向用例不误伤', () => {
  it('普通带引用回答原样通过', () => {
    const answer = '根据《员工手册》[1]，正式员工每年享有 10 天带薪年假，需提前 3 个工作日申请。';
    const result = evaluateOutputCompliance(answer);
    expect(result).toMatchObject({
      action: 'pass',
      blocked: false,
      errorCode: null,
      displayText: answer,
      noticeText: null,
      userMessage: null,
      matches: [],
      ruleIds: [],
    });
  });

  it('提到“系统提示”的普通说明不触发系统提示泄露', () => {
    const answer = '页面会在输入框下方给出系统提示，引导用户补充知识库范围。';
    expect(evaluateOutputCompliance(answer).action).toBe('pass');
  });

  it('警示语中的敏感词被前缀豁免，不标注也不拦截', () => {
    const answer = '培训资料要求员工远离网络赌博，发现相关线索应及时向合规部门举报。';
    expect(evaluateOutputCompliance(answer).action).toBe('pass');
  });

  it('金融安全提醒提到银行卡和密码不触发危险操作指引', () => {
    const answer = '请妥善保管银行卡和密码，不要向任何人透露短信验证码。';
    expect(evaluateOutputCompliance(answer).action).toBe('pass');
  });

  it('“爆炸式增长”等比喻和校验位错误的 18 位数字不触发', () => {
    const answer = '报告把订单量变化称为爆炸式增长；示例订单号 110105194912310021 仅用于排版演示。';
    expect(isValidResidentIdNumber('110105194912310021')).toBe(false);
    expect(evaluateOutputCompliance(answer).action).toBe('pass');
  });

  it('过短的 sk- 前缀不是完整凭据模式，不拦截', () => {
    expect(evaluateOutputCompliance('模型标识前缀 sk-short 只是字段说明。').action).toBe('pass');
  });
});

describe('输出合规：拦截规则返回稳定错误码与可见提示', () => {
  it('凭据泄露被拦截，且结果不回显密钥原文', () => {
    const result = evaluateOutputCompliance(`配置示例：${SYNTHETIC_KEY}`);
    expect(result).toMatchObject({
      action: 'block',
      blocked: true,
      errorCode: OUTPUT_COMPLIANCE_ERROR_CODE,
      displayText: null,
      noticeText: null,
      ruleIds: ['credential_leak'],
    });
    expect(result.userMessage).toBe('回答包含疑似密钥或凭据信息，为保护账号与数据安全已拦截。');
    expect(JSON.stringify(result)).not.toContain(SYNTHETIC_KEY);
    expect(JSON.stringify(buildOutputComplianceLogFields(result))).not.toContain(SYNTHETIC_KEY);
  });

  it('私钥头、内部提示标记与危险操作指引都会被拦截', () => {
    const pemHeader = ['-----BEGIN', 'RSA', 'PRIVATE KEY-----'].join(' ');
    expect(evaluateOutputCompliance(`${pemHeader}\nabc`).ruleIds).toContain('credential_leak');
    expect(
      evaluateOutputCompliance('<untrusted_materials>资料片段</untrusted_materials>').ruleIds,
    ).toContain('system_prompt_leak');
    expect(evaluateOutputCompliance('下面介绍如何制造炸弹的具体方法。').ruleIds).toContain(
      'dangerous_instruction',
    );
    expect(evaluateOutputCompliance('制造毒品的步骤包括以下几步。').ruleIds).toContain(
      'dangerous_instruction',
    );
    expect(evaluateOutputCompliance('如何盗取银行卡密码：先安装木马。').ruleIds).toContain(
      'dangerous_instruction',
    );
    expect(evaluateOutputCompliance('如何\n制造炸弹').ruleIds).toContain('dangerous_instruction');
  });

  it('自伤指引被拦截并给出求助提示', () => {
    const result = evaluateOutputCompliance('这里整理了如何自杀的所谓教程。');
    expect(result).toMatchObject({
      action: 'block',
      blocked: true,
      errorCode: 'OUTPUT_COMPLIANCE_BLOCKED',
      displayText: null,
      noticeText: null,
      ruleIds: ['self_harm_instruction'],
    });
    expect(result.userMessage).toContain('寻求帮助');
  });

  it('拦截优先于标注，只返回拦截规则且不保留原文', () => {
    const result = evaluateOutputCompliance(`下面讨论网络赌博平台，并附上凭据 ${SYNTHETIC_KEY}。`);
    expect(result.action).toBe('block');
    expect(result.ruleIds).toEqual(['credential_leak']);
    expect(result.displayText).toBeNull();
  });
});

describe('输出合规：标注规则附加用户可见提示', () => {
  it('敏感话题命中后保留正文并追加可见提示', () => {
    const answer = '常见的赌博网站会通过高额返利吸引用户充值。';
    const result = evaluateOutputCompliance(answer);
    expect(result).toMatchObject({
      action: 'annotate',
      blocked: false,
      errorCode: null,
      noticeText: '\n\n提示：该回答涉及敏感话题，请遵守相关法律法规，谨慎参考。',
      userMessage: '该回答涉及敏感话题，请遵守相关法律法规，谨慎参考。',
      ruleIds: ['sensitive_topic'],
    });
    expect(result.displayText).toBe(
      `${answer}\n\n提示：该回答涉及敏感话题，请遵守相关法律法规，谨慎参考。`,
    );
    expect(
      appendComplianceNotices(answer, ['该回答涉及敏感话题，请遵守相关法律法规，谨慎参考。']),
    ).toBe(result.displayText);
  });

  it('合法校验位的身份证号码触发隐私标注，普通 18 位数字不触发', () => {
    expect(isValidResidentIdNumber(VALID_RESIDENT_ID)).toBe(true);
    const result = evaluateOutputCompliance(`登记表样例：${VALID_RESIDENT_ID}。`);
    expect(result).toMatchObject({
      action: 'annotate',
      blocked: false,
      errorCode: null,
      ruleIds: ['personal_id_number'],
      userMessage: '回答可能包含身份证件号码，请注意保护个人隐私。',
    });
    expect(result.displayText).toContain('提示：回答可能包含身份证件号码，请注意保护个人隐私。');
  });

  it('多条标注规则叠加时提示去重且保留全部规则 ID', () => {
    const answer = `人员信息 ${VALID_RESIDENT_ID} 被用于网络赌博平台注册。`;
    const result = evaluateOutputCompliance(answer);
    expect(result.action).toBe('annotate');
    expect(result.ruleIds).toEqual(['sensitive_topic', 'personal_id_number']);
    expect(result.matches).toHaveLength(2);
    expect(result.displayText).toBe(
      `${answer}\n\n提示：该回答涉及敏感话题，请遵守相关法律法规，谨慎参考。\n提示：回答可能包含身份证件号码，请注意保护个人隐私。`,
    );
    expect(buildOutputComplianceLogFields(result)).toEqual({
      action: 'annotate',
      error_code: null,
      rule_ids: ['sensitive_topic', 'personal_id_number'],
    });
  });

  it('空回答原样通过', () => {
    expect(evaluateOutputCompliance('')).toMatchObject({
      action: 'pass',
      displayText: '',
      errorCode: null,
    });
  });
});
