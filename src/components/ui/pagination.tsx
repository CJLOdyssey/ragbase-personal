'use client';

import { Icon } from '@/components/icons';

export interface PaginationProps {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
}

/** Shared list pagination with accessible prev/next controls. */
export function Pagination({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
}: PaginationProps) {
  const safeTotalPages = Math.max(1, totalPages);
  const start = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(totalItems, page * pageSize);
  return (
    <div className="pagination">
      <span>{totalItems === 0 ? '共 0 条' : `共 ${totalItems} 条 · 当前 ${start}–${end}`}</span>
      <div className="pagination-actions">
        <button
          type="button"
          className="icon-btn"
          aria-label="上一页"
          title="上一页"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <Icon name="chevron-left" size={16} />
        </button>
        <span aria-live="polite">
          第 {page} / {safeTotalPages} 页
        </span>
        <button
          type="button"
          className="icon-btn"
          aria-label="下一页"
          title="下一页"
          disabled={page >= safeTotalPages}
          onClick={() => onPageChange(page + 1)}
        >
          <Icon name="chevron-right" size={16} />
        </button>
      </div>
    </div>
  );
}
