'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { FileTypeIcon } from '@/components/composer/file_type_icon';
import {
  resolveCitationRank,
  type ChatCitationItem,
  type ChatRunItem,
  type QuoteChipItem,
} from '@/lib/ui/chat_page';

const QUOTE_CHIP_GAP = 8;
const QUOTE_MORE_WIDTH = 44;

export interface QuoteChipsProps {
  chips: QuoteChipItem[];
  onOpen: (index: number) => void;
}

/** 原型 t56-quote-overflow：引用文件默认单行展示，溢出折叠为 +N，点击展开/收起。 */
export function QuoteChips({ chips, onOpen }: QuoteChipsProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [visibleCount, setVisibleCount] = useState(chips.length);

  const layout = useCallback(() => {
    if (expanded) {
      setVisibleCount(chips.length);
      return;
    }
    const wrap = wrapRef.current;
    const measure = measureRef.current;
    if (!wrap || !measure) return;
    const available = wrap.clientWidth;
    if (available <= 0) return;
    const items = Array.from(measure.children) as HTMLElement[];
    let used = 0;
    let count = 0;
    for (let index = 0; index < items.length; index += 1) {
      const width = items[index]?.getBoundingClientRect().width ?? 0;
      const isLast = index === items.length - 1;
      const reserve = isLast ? 0 : QUOTE_MORE_WIDTH + QUOTE_CHIP_GAP;
      const gap = count > 0 ? QUOTE_CHIP_GAP : 0;
      if (used + gap + width + reserve <= available) {
        used += gap + width;
        count += 1;
      } else {
        break;
      }
    }
    setVisibleCount(Math.max(1, Math.min(chips.length, count)));
  }, [chips.length, expanded]);

  useLayoutEffect(() => {
    const raf = requestAnimationFrame(() => layout());
    return () => cancelAnimationFrame(raf);
  }, [layout, chips]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const observer = new ResizeObserver(() => layout());
    observer.observe(wrap);
    return () => observer.disconnect();
  }, [layout]);

  const visible = expanded ? chips : chips.slice(0, visibleCount);
  const hasOverflow = visibleCount < chips.length;

  return (
    <div className={`fg-quote-chips${expanded ? ' is-expanded' : ''}`} ref={wrapRef}>
      <div className="fg-quote-measure" ref={measureRef} aria-hidden="true">
        {chips.map((chip) => (
          <span className="fg-quote-chip" key={`measure-${chip.index}-${chip.document_id}`}>
            <span className="fg-quote-chip-idx">{chip.index}</span>
            <FileTypeIcon name={chip.document_name} size={14} />
            <span className="fg-quote-chip-name">{chip.document_name}</span>
          </span>
        ))}
      </div>
      {visible.map((chip) => (
        <button
          type="button"
          className="fg-quote-chip"
          key={`${chip.index}-${chip.document_id}`}
          title={chip.document_name}
          onClick={() => onOpen(chip.index)}
        >
          <span className="fg-quote-chip-idx">{chip.index}</span>
          <FileTypeIcon name={chip.document_name} size={14} className="fg-quote-chip-ico" />
          <span className="fg-quote-chip-name">{chip.document_name}</span>
        </button>
      ))}
      {hasOverflow || expanded ? (
        <button
          type="button"
          className="fg-quote-more"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? '收起' : `+${chips.length - visibleCount}`}
        </button>
      ) : null}
    </div>
  );
}

export interface ChatSourcesDrawerProps {
  run: ChatRunItem;
  focusIndex: number | null;
  kbNames: ReadonlyMap<string, string>;
  onFocusChange: (index: number) => void;
  onClose: () => void;
}

/** 原型 renderSourcesModal：右侧引用详情抽屉（引用 i / total、综合排名、上一条/下一条）。 */
export function ChatSourcesDrawer({
  run,
  focusIndex,
  kbNames,
  onFocusChange,
  onClose,
}: ChatSourcesDrawerProps) {
  const router = useRouter();
  const list = run.citations;
  if (list.length === 0) {
    return (
      <div
        className="fg-src-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <aside className="fg-src-drawer" role="dialog" aria-modal="true" aria-label="引用详情">
          <div className="fg-src-drawer-head">
            <div className="fg-src-drawer-top">
              <span className="fg-src-drawer-file">引用</span>
              <button
                type="button"
                className="fg-src-tool fg-src-close"
                aria-label="关闭"
                onClick={onClose}
              >
                <Icon name="x" size={18} />
              </button>
            </div>
          </div>
          <div className="fg-src-drawer-content">
            <div className="fg-src-detail-note">暂无引用内容</div>
          </div>
        </aside>
      </div>
    );
  }
  const rawIndex = focusIndex && Number.isFinite(focusIndex) ? focusIndex : 1;
  const index = Math.min(Math.max(1, rawIndex), list.length);
  const citation: ChatCitationItem = list[index - 1]!;
  const kbName = kbNames.get(citation.kb_id) || '当前知识库';
  const rank = resolveCitationRank(list, index);
  const documentName = citation.document_name || '未命名文档';
  return (
    <div
      className="fg-src-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        className="fg-src-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`引用详情：${documentName}`}
      >
        <div className="fg-src-drawer-head">
          <div className="fg-src-drawer-top">
            <FileTypeIcon name={documentName} size={20} />
            <span className="fg-src-drawer-file" title={documentName}>
              {documentName}
            </span>
            {!citation.document_deleted ? (
              <button
                type="button"
                className="fg-src-tool"
                title="在知识库中打开"
                aria-label="在知识库中打开"
                onClick={() => router.push(`/knowledge-bases/${citation.kb_id}`)}
              >
                <Icon name="external-link" size={15} />
              </button>
            ) : null}
            <button
              type="button"
              className="fg-src-tool fg-src-close"
              aria-label="关闭"
              onClick={onClose}
            >
              <Icon name="x" size={18} />
            </button>
          </div>
          <div className="fg-src-drawer-meta">
            来源知识库：{citation.document_deleted ? `${kbName}（原文档已删除）` : kbName}
          </div>
        </div>
        <div className="fg-src-detail-bar">
          <span className="fg-src-detail-count">
            引用 {index} / {list.length}
          </span>
          <span className="fg-src-rank">综合排名: {rank}</span>
          <span className="fg-src-detail-nav">
            <button
              type="button"
              disabled={index <= 1}
              aria-label="上一条引用"
              onClick={() => onFocusChange(index - 1)}
            >
              <Icon name="chevron-up" size={15} />
            </button>
            <button
              type="button"
              disabled={index >= list.length}
              aria-label="下一条引用"
              onClick={() => onFocusChange(index + 1)}
            >
              <Icon name="chevron-down" size={15} />
            </button>
          </span>
        </div>
        <div className="fg-src-detail-note">
          此处仅显示实际引用内容，若数据有更新，此处不会实时更新
        </div>
        <div className="fg-src-drawer-content">
          <div className="fg-src-detail-text">
            <div className="fg-src-detail-quote">{citation.text}</div>
          </div>
        </div>
      </aside>
    </div>
  );
}
