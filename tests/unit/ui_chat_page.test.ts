import { describe, expect, it } from 'vitest';
import { fileTypeLabel, formatFileSize, resolveFileTypeIconKey } from '@/lib/ui/file_type_icons';
import {
  buildRetrievalSummary,
  canRegenerateRun,
  consumeSseBuffer,
  formatCitationPercent,
  formatCitationPercentPrecise,
  formatRunDuration,
  parseChatHandoff,
  resolveChatErrorText,
  resolveChatRunThinking,
  resolveFeedbackAction,
  resolveQuoteChips,
  resolveThinkingSeconds,
  resolveThinkingState,
  splitAnswerParagraphs,
  thinkingStateLabel,
  tokenizeCitations,
  tokenizeRichInline,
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
      '检索到 4 条相关资料，按相关度排序后选取 3 条用于回答。',
    );
    expect(buildRetrievalSummary({ hitCount: 0, selectedCount: 2 })).toBe('');
    expect(
      resolveChatRunThinking({
        thinking: '  ',
        citations: [{ chunk_id: 'c1' } as never, { chunk_id: 'c2' } as never],
        answer_type: 'rag',
        status: 'completed',
      }),
    ).toBe('已选取 2 条相关资料用于回答。');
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

  it('resolves terminal regeneration eligibility', () => {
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
    expect(resolveChatErrorText('OUTPUT_COMPLIANCE_BLOCKED')).toBe(
      '回答未通过内容合规检查，已拦截。',
    );
    expect(resolveChatErrorText('SOMETHING_NEW')).toBe('回答生成失败，请稍后重试。');
  });
});

describe('T56 chat reflow helpers', () => {
  it('tokenizes bold, inline code, links and citations without emitting internal terms', () => {
    expect(tokenizeRichInline('**重点**[1] 与 `code` 和 [官网](https://example.com)', 1)).toEqual([
      { type: 'bold', value: '重点' },
      { type: 'citation', value: '[1]', index: 1 },
      { type: 'text', value: ' 与 ' },
      { type: 'code', value: 'code' },
      { type: 'text', value: ' 和 ' },
      { type: 'link', value: '官网', href: 'https://example.com' },
    ]);
    expect(tokenizeRichInline('越界[3]', 1)).toEqual([{ type: 'text', value: '越界[3]' }]);
  });

  it('derives thinking state, label and duration for live / done / interrupted runs', () => {
    const created = '2027-01-01T00:00:00.000Z';
    const live = { status: 'generating', created_at: created, latency_ms: null, streaming: true };
    expect(resolveThinkingState(live)).toBe('thinking');
    expect(thinkingStateLabel('thinking')).toBe('正在思考');
    expect(resolveThinkingSeconds(live, new Date(created).getTime() + 2500)).toBe(2);
    const done = { status: 'completed', created_at: created, latency_ms: 4200 };
    expect(resolveThinkingState(done)).toBe('done');
    expect(thinkingStateLabel('done')).toBe('思考完成');
    expect(resolveThinkingSeconds(done, 0)).toBe(4);
    const interrupted = { status: 'cancelled', created_at: created, latency_ms: null };
    expect(resolveThinkingState(interrupted)).toBe('interrupted');
    expect(thinkingStateLabel('interrupted')).toBe('思考中断');
    expect(resolveThinkingSeconds(interrupted, new Date(created).getTime() + 1500)).toBe(1);
    expect(formatRunDuration(3400)).toBe('3.40s');
    expect(formatRunDuration(null)).toBeNull();
  });

  it('dedupes quote chips by document name and toggles feedback on repeated click', () => {
    const citation = (name: string, id: string) =>
      ({
        document_name: name,
        document_id: id,
        kb_id: 'kb',
        chunk_id: id,
        similarity: 0.9,
        text: '',
        metadata: {},
        document_deleted: false,
        chunk_index: 0,
      }) as never;
    expect(
      resolveQuoteChips([citation('a.pdf', '1'), citation('b.pdf', '2'), citation('a.pdf', '3')]),
    ).toEqual([
      { index: 1, document_id: '1', document_name: 'a.pdf', kb_id: 'kb' },
      { index: 2, document_id: '2', document_name: 'b.pdf', kb_id: 'kb' },
    ]);
    expect(resolveFeedbackAction('good', 'good')).toEqual({ next: null, action: 'remove' });
    expect(resolveFeedbackAction('good', 'bad')).toEqual({ next: 'bad', action: 'create' });
    expect(resolveFeedbackAction(null, 'good')).toEqual({ next: 'good', action: 'create' });
  });

  it('resolves file icons, labels and sizes from the prototype assets', () => {
    expect(resolveFileTypeIconKey('报告.PDF')).toBe('pdf.svg');
    expect(resolveFileTypeIconKey('unknown.bin')).toBe('genericfile.svg');
    expect(resolveFileTypeIconKey('archive.tar')).toBe('archive.svg');
    expect(fileTypeLabel('年度报告.pdf')).toBe('PDF');
    expect(fileTypeLabel('README')).toBe('文件');
    expect(formatFileSize(2.3 * 1024 * 1024)).toBe('2.3 MB');
    expect(formatFileSize(1536)).toBe('2 KB');
    expect(formatFileSize(0)).toBe('');
  });
});
