import { describe, expect, it } from 'vitest';
import {
  buildRetrievalSummary,
  canRegenerateRun,
  consumeSseBuffer,
  formatCitationPercent,
  formatCitationPercentPrecise,
  parseChatHandoff,
  resolveChatErrorText,
  resolveChatKbLabel,
  resolveChatRunThinking,
  splitAnswerParagraphs,
  tokenizeCitations,
} from '@/lib/ui/chat_page';

const DOC_A = '11111111-1111-4111-8111-111111111111';
const DOC_B = '22222222-2222-4222-8222-222222222222';

describe('chat page helpers', () => {
  it('parses a handoff question and sanitizes attachment ids within the backend limit', () => {
    expect(
      parseChatHandoff({
        ask: '  如何配置模型？ ',
        attachments: `${DOC_A}, not-a-uuid, ${DOC_B}, ${DOC_A.toUpperCase()}`,
      }),
    ).toEqual({
      question: '如何配置模型？',
      attachmentIds: [DOC_A, DOC_B],
    });
    expect(parseChatHandoff({ ask: ['  ', ' 第二问 '], attachments: '' })).toEqual({
      question: '第二问',
      attachmentIds: [],
    });
    expect(parseChatHandoff({ ask: '   ', attachments: 'invalid' })).toEqual({
      question: null,
      attachmentIds: [],
    });
    const six = Array.from(
      { length: 6 },
      (_, index) => `${index + 1}1111111-1111-4111-8111-111111111111`,
    );
    expect(
      parseChatHandoff({ ask: '限制附件', attachments: six.join(',') }).attachmentIds,
    ).toHaveLength(5);
  });

  it('reassembles split SSE chunks, parses JSON and recognizes the DONE frame', () => {
    const first = consumeSseBuffer('', 'event: meta\ndata: {"run_id":"r1"}\n\nevent: del');
    expect(first.rest).toBe('event: del');
    expect(first.frames).toEqual([{ event: 'meta', data: { run_id: 'r1' }, done: false }]);
    const second = consumeSseBuffer(
      first.rest,
      'ta\ndata: {"content":"你好"}\n\ndata: [DONE]\n\nevent: note\ndata: plain text\n\n',
    );
    expect(second.rest).toBe('');
    expect(second.frames).toEqual([
      { event: 'delta', data: { content: '你好' }, done: false },
      { event: 'message', data: null, done: true },
      { event: 'note', data: 'plain text', done: false },
    ]);
  });

  it('splits paragraphs and only turns in-range citation markers into buttons', () => {
    expect(splitAnswerParagraphs('\r\n第一段[1]\r\n\r\n第二段 [2]\n续行  ')).toEqual([
      '第一段[1]',
      '第二段 [2]\n续行',
    ]);
    expect(splitAnswerParagraphs('   ')).toEqual([]);
    expect(tokenizeCitations('结论[1]，越界[3]。', 2)).toEqual([
      { type: 'text', value: '结论' },
      { type: 'citation', value: '[1]', index: 1 },
      { type: 'text', value: '，越界[3]。' },
    ]);
    expect(tokenizeCitations('无引用', 0)).toEqual([{ type: 'text', value: '无引用' }]);
  });

  it('derives truthful retrieval rationale and only falls back when citations exist', () => {
    expect(buildRetrievalSummary({ hitCount: 4, selectedCount: 3 })).toBe(
      '检索到 4 个相关分块，按相关度排序后选取 3 条作为回答依据。',
    );
    expect(buildRetrievalSummary({ hitCount: 0, selectedCount: 2 })).toBe('');
    expect(
      resolveChatRunThinking({
        thinking: '  ',
        citations: [{ chunk_id: 'c1' } as never, { chunk_id: 'c2' } as never],
        answer_type: 'rag',
        status: 'completed',
      }),
    ).toBe('已选取 2 条相关分块作为回答依据。');
    expect(
      resolveChatRunThinking({
        thinking: '模型思考摘要',
        citations: [],
        answer_type: 'rag',
        status: 'completed',
      }),
    ).toBe('模型思考摘要');
    expect(
      resolveChatRunThinking({
        thinking: null,
        citations: [{ chunk_id: 'c1' } as never],
        answer_type: 'no_hit',
        status: 'completed',
      }),
    ).toBeNull();
    expect(
      resolveChatRunThinking({
        thinking: null,
        citations: [{ chunk_id: 'c1' } as never],
        answer_type: 'rag',
        status: 'generating',
      }),
    ).toBeNull();
  });

  it('formats citation percentages with clamping and safe limits', () => {
    expect(formatCitationPercent(0.924)).toBe(92);
    expect(formatCitationPercent(1.2)).toBe(100);
    expect(formatCitationPercent(-0.1)).toBe(0);
    expect(formatCitationPercent(Number.NaN)).toBe(0);
    expect(formatCitationPercentPrecise(0.92)).toBe('92.0');
    expect(formatCitationPercentPrecise(0.811)).toBe('81.1');
    expect(formatCitationPercentPrecise(Number.NaN)).toBe('0.0');
  });

  it('resolves session knowledge-base labels and terminal regeneration eligibility', () => {
    const kbs = [
      { id: 'kb-1', name: '产品手册' },
      { id: 'kb-2', name: '客服问答库' },
    ];
    expect(resolveChatKbLabel([], kbs)).toBe('未选择知识库');
    expect(resolveChatKbLabel(['kb-1'], kbs)).toBe('产品手册');
    expect(resolveChatKbLabel(['kb-1', 'kb-2'], kbs)).toBe('全部知识库');
    expect(resolveChatKbLabel(['kb-1', 'missing'], kbs)).toBe('已选 2 个知识库');
    expect(resolveChatKbLabel(['gone'], kbs)).toBe('知识库');
    expect(canRegenerateRun({ status: 'completed' })).toBe(true);
    expect(canRegenerateRun({ status: 'failed' })).toBe(true);
    expect(canRegenerateRun({ status: 'cancelled' })).toBe(true);
    expect(canRegenerateRun({ status: 'generating' })).toBe(false);
  });

  it('maps backend error codes to user-facing messages with a safe fallback', () => {
    expect(resolveChatErrorText('MODEL_NOT_CONFIGURED')).toContain('尚未配置可用的对话模型');
    expect(resolveChatErrorText('MODEL_TIMEOUT')).toContain('超时');
    expect(resolveChatErrorText('RETRIEVAL_FAILED')).toContain('检索失败');
    expect(resolveChatErrorText('MODEL_UNAVAILABLE')).toContain('暂时不可用');
    expect(resolveChatErrorText('SOMETHING_NEW')).toBe('回答生成失败，请稍后重试。');
  });
});
