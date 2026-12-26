'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Icon, type IconName } from '@/components/icons';
import {
  type ComposerAttachment,
  type HomeKnowledgeBase,
  type HomeModelOption,
  fileExtension,
  isAllKnowledgeBaseSelected,
} from '@/lib/ui/chat_home';
import { REASONING_EFFORT_OPTIONS, reasoningEffortLabel } from '@/lib/ui/reasoning';
import type { ReasoningEffort } from '@/lib/model/validation';

/** Type block colour + icon per extension; falls back to a neutral file block. */
const FILE_KIND: Record<string, { tint: string; icon: IconName }> = {
  PDF: { tint: 'pdf', icon: 'file-text' },
  DOC: { tint: 'doc', icon: 'file-text' },
  DOCX: { tint: 'doc', icon: 'file-text' },
  XLS: { tint: 'xls', icon: 'file-spreadsheet' },
  XLSX: { tint: 'xls', icon: 'file-spreadsheet' },
  CSV: { tint: 'xls', icon: 'file-spreadsheet' },
  PPT: { tint: 'ppt', icon: 'presentation' },
  PPTX: { tint: 'ppt', icon: 'presentation' },
  PNG: { tint: 'img', icon: 'file-image' },
  JPG: { tint: 'img', icon: 'file-image' },
  JPEG: { tint: 'img', icon: 'file-image' },
  WEBP: { tint: 'img', icon: 'file-image' },
  MD: { tint: 'txt', icon: 'file-text' },
  TXT: { tint: 'txt', icon: 'file-text' },
};

function fileKind(ext: string): { tint: string; icon: IconName; label: string } {
  const hit = FILE_KIND[ext];
  if (hit) {
    return { ...hit, label: ext };
  }
  return { tint: 'txt', icon: 'file-text', label: ext || 'FILE' };
}

function attachmentMeta(item: ComposerAttachment): { text: string; tone: string } {
  const kind = fileKind(item.ext);
  if (item.status === 'uploading') {
    return { text: item.progress > 0 ? `上传中 ${item.progress}%` : '上传中…', tone: 'busy' };
  }
  if (item.status === 'failed') {
    return { text: item.message ?? '上传失败 · 点此重试', tone: 'fail' };
  }
  const parts = [kind.label];
  if (item.kbName) {
    parts.push(item.kbName);
  }
  parts.push(item.status === 'parsing' ? '解析中，完成后可用' : '已就绪');
  return { text: parts.join(' · '), tone: item.status === 'parsing' ? 'busy' : 'ok' };
}

export interface ComposerAttachmentTrackProps {
  items: ComposerAttachment[];
  onRemove: (key: string) => void;
  onRetry?: (key: string) => void;
}

/** Selected files above the input card: one horizontally scrollable row, never folded. */
export function ComposerAttachmentTrack({
  items,
  onRemove,
  onRetry,
}: ComposerAttachmentTrackProps) {
  if (items.length === 0) {
    return null;
  }
  return (
    <div className="cmp-files" role="list" aria-label="待发送的文件">
      <div className="cmp-files-track">
        {items.map((item) => {
          const kind = fileKind(item.ext);
          const meta = attachmentMeta(item);
          return (
            <div
              className={`cmp-file is-${meta.tone}`}
              key={item.key}
              role="listitem"
              aria-label={`${item.name}，${meta.text}`}
            >
              <span className={`cmp-file-type t-${kind.tint}`} aria-hidden="true">
                {kind.tint === 'img' ? <Icon name={kind.icon} size={16} /> : kind.label}
              </span>
              <span className="cmp-file-main">
                <span className="cmp-file-name" title={item.name}>
                  {item.name}
                </span>
                <span className="cmp-file-meta">
                  {meta.tone === 'fail' && onRetry ? (
                    <button
                      type="button"
                      className="cmp-file-retry"
                      onClick={() => onRetry(item.key)}
                    >
                      {meta.text}
                    </button>
                  ) : (
                    meta.text
                  )}
                </span>
              </span>
              <button
                type="button"
                className="cmp-file-x"
                aria-label={`移除 ${item.name}`}
                onClick={() => onRemove(item.key)}
              >
                <Icon name="x" size={12} />
              </button>
              {item.status === 'uploading' ? (
                <span className="cmp-file-bar" aria-hidden="true">
                  <i style={{ width: `${item.progress}%` }} />
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface ComposerPlusMenuProps {
  id: string;
  knowledgeBases: HomeKnowledgeBase[];
  selectedKbIds: string[];
  kbLabel: string;
  uploadBusy: boolean;
  onToggleKb: (kbId: string) => void;
  onSelectAllKb: () => void;
  onClearKb: () => void;
  onUpload: () => void;
  /** Optional third row: opens the long-term memory dialog when the page has one. */
  memoryCount?: number;
  onOpenMemory?: () => void;
}

/** `＋` menu: upload a file, or choose knowledge bases through an in-panel second level. */
export function ComposerPlusMenu({
  id,
  knowledgeBases,
  selectedKbIds,
  kbLabel,
  uploadBusy,
  onToggleKb,
  onSelectAllKb,
  onClearKb,
  onUpload,
  memoryCount,
  onOpenMemory,
}: ComposerPlusMenuProps) {
  const [sub, setSub] = useState(false);
  const allIds = knowledgeBases.map((item) => item.id);
  const allSelected = isAllKnowledgeBaseSelected(selectedKbIds, allIds);
  const pickedCount = allIds.filter((kbId) => selectedKbIds.includes(kbId)).length;

  return (
    <div id={id} className={`cmp-pop${sub ? ' is-sub' : ''}`} role="menu" aria-label="添加资料">
      {sub ? (
        <div className="cmp-sub">
          <button type="button" className="cmp-sub-back" onClick={() => setSub(false)}>
            <Icon name="chevron-left" size={13} />
            选择知识库
          </button>
          {knowledgeBases.length === 0 ? (
            <div className="cmp-empty">
              <p className="cmp-empty-title">还没有知识库</p>
              <p className="cmp-empty-desc">创建知识库并导入资料后，回答才能引用其中的内容。</p>
              <Link className="cmp-empty-action" href="/knowledge-bases">
                去创建知识库
                <Icon name="chevron-right" size={12} />
              </Link>
            </div>
          ) : (
            <>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={pickedCount === 0}
                className={`cmp-item${pickedCount === 0 ? ' is-checked' : ''}`}
                onClick={onClearKb}
              >
                <span className="cmp-check" aria-hidden="true">
                  <Icon name="check" size={11} />
                </span>
                <span className="cmp-item-label">不使用知识库</span>
              </button>
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={allSelected}
                className={`cmp-item${allSelected ? ' is-checked' : ''}`}
                onClick={() => (allSelected ? onClearKb() : onSelectAllKb())}
              >
                <span className="cmp-check" aria-hidden="true">
                  <Icon name="check" size={11} />
                </span>
                <span className="cmp-item-label">全部知识库</span>
              </button>
              {knowledgeBases.map((item) => {
                const checked = selectedKbIds.includes(item.id);
                return (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={checked}
                    className={`cmp-item${checked ? ' is-checked' : ''}`}
                    key={item.id}
                    onClick={() => onToggleKb(item.id)}
                  >
                    <span className="cmp-check" aria-hidden="true">
                      <Icon name="check" size={11} />
                    </span>
                    <span className="cmp-item-label">{item.name}</span>
                  </button>
                );
              })}
              <div className="cmp-sub-foot">
                <span className="cmp-sub-count">
                  {pickedCount === 0
                    ? '已关闭检索 · 本次回答不会引用资料'
                    : allSelected
                      ? `已选全部 ${pickedCount} 个知识库`
                      : `已选 ${pickedCount} 个 · 可多选`}
                </span>
                <button type="button" className="cmp-sub-done" onClick={() => setSub(false)}>
                  完成
                </button>
              </div>
            </>
          )}
        </div>
      ) : (
        <>
          <div className="cmp-pop-caption">添加</div>
          <button
            type="button"
            role="menuitem"
            className="cmp-item"
            onClick={onUpload}
            disabled={uploadBusy}
          >
            <Icon name="upload" size={15} />
            <span className="cmp-item-label">{uploadBusy ? '上传中…' : '上传文件或图片'}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="cmp-item"
            onClick={() => setSub(true)}
            aria-haspopup="menu"
          >
            <Icon name="book-open" size={15} />
            <span className="cmp-item-label">选择知识库</span>
            <span className="cmp-item-tail">{kbLabel}</span>
            <Icon name="chevron-right" size={12} />
          </button>
          {onOpenMemory ? (
            <>
              <div className="cmp-divider" />
              <button type="button" role="menuitem" className="cmp-item" onClick={onOpenMemory}>
                <Icon name="brain" size={15} />
                <span className="cmp-item-label">长期记忆</span>
                <span className="cmp-item-tail">{memoryCount ?? 0} 条</span>
              </button>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}

export interface ComposerModelMenuProps {
  id: string;
  models: HomeModelOption[];
  activeModelId: string | null;
  pendingModelId: string | null;
  onPick: (modelId: string) => void;
  /** Current reasoning effort tier (low / medium / high). */
  reasoningEffort: ReasoningEffort;
  onPickReasoningEffort: (value: ReasoningEffort) => void;
}

/** Model menu: pick the chat model used for answers, or jump out to add one. */
export function ComposerModelMenu({
  id,
  models,
  activeModelId,
  pendingModelId,
  onPick,
  reasoningEffort,
  onPickReasoningEffort,
}: ComposerModelMenuProps) {
  const [effortOpen, setEffortOpen] = useState(false);
  return (
    <div id={id} className="cmp-pop is-model" role="menu" aria-label="选择模型">
      <div className="cmp-pop-caption">选择模型</div>
      {models.length === 0 ? (
        <div className="cmp-empty">
          <p className="cmp-empty-title">还没有可用模型</p>
          <p className="cmp-empty-desc">先在「模型服务」里接入服务商并添加对话模型。</p>
          <Link className="cmp-empty-action" href="/ai-services">
            去添加模型
            <Icon name="chevron-right" size={12} />
          </Link>
        </div>
      ) : (
        <>
          {models.map((model) => {
            const active = model.id === activeModelId;
            const busy = model.id === pendingModelId;
            return (
              <button
                type="button"
                role="menuitemradio"
                aria-checked={active}
                className={`cmp-item is-model-item${active ? ' is-checked' : ''}`}
                key={model.id}
                disabled={busy}
                onClick={() => onPick(model.id)}
              >
                <Icon name="box" size={15} />
                <span className="cmp-item-label" title={model.name}>
                  {model.name}
                </span>
                {busy ? <span className="cmp-model-busy">切换中</span> : null}
                <Icon name="check" size={13} />
              </button>
            );
          })}
          {/* 与原型顺序一致：模型条目 → 添加模型 → 分隔线 → 推理强度 */}
          <Link className="cmp-item" href="/ai-services" role="menuitem">
            <Icon name="plus" size={15} />
            <span className="cmp-item-label">添加模型</span>
            <Icon name="external-link" size={12} />
          </Link>
          <div className="cmp-divider" />
          {/* 推理强度：五档随请求下发；极高/最高 在 OpenAI 兼容通道上按 high 发送 */}
          <div className="cmp-effort-wrap">
            <button
              type="button"
              className={`cmp-item is-effort${effortOpen ? ' is-open' : ''}`}
              aria-haspopup="menu"
              aria-expanded={effortOpen}
              onClick={() => setEffortOpen((current) => !current)}
            >
              <Icon name="sun-burst" size={15} />
              <span className="cmp-item-label">推理强度</span>
              <span className="cmp-item-tail">{reasoningEffortLabel(reasoningEffort)}</span>
              <Icon name="chevron-right" size={12} />
            </button>
            {effortOpen ? (
              <div className="cmp-effort-pop" role="menu" aria-label="推理强度">
                {REASONING_EFFORT_OPTIONS.map((option) => {
                  const active = option.value === reasoningEffort;
                  return (
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      className={`cmp-item${active ? ' is-checked' : ''}`}
                      key={option.value}
                      title={option.hint}
                      onClick={() => {
                        onPickReasoningEffort(option.value);
                        setEffortOpen(false);
                      }}
                    >
                      <span className="cmp-item-label">{option.label}</span>
                      <Icon name="check" size={13} />
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}

/** Shared file-extension helper re-exported for callers building attachment items. */
export { fileExtension };
