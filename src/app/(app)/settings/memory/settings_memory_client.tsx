'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { ConfirmDialog } from '@/components/ui/confirm_dialog';
import { useToast } from '@/components/ui/toast';
import { apiRequest, getApiErrorMessage } from '@/lib/ui/api_client';
import {
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_QUICK_TEMPLATES,
  formatMemoryRelativeTime,
  memoryMasterDescription,
  memoryMasterToast,
  memorySummaryText,
  parseMemoryItem,
  parseMemoryMasterEnabled,
  removeMemoryItems,
  replaceMemoryItem,
  sortMemories,
  upsertMemoryItem,
  validateMemoryContent,
} from '@/lib/ui/memories';
import type { MemoryItem } from '@/lib/ui/memories';

export interface SettingsMemoryClientProps {
  initialMasterEnabled: boolean;
  initialMemories: readonly MemoryItem[];
  initialTrashCount: number;
}

/** Long-term-memory manager backed by the real memory and settings APIs. */
export function SettingsMemoryClient({
  initialMasterEnabled,
  initialMemories,
  initialTrashCount,
}: SettingsMemoryClientProps) {
  const { showToast } = useToast();
  const [masterEnabled, setMasterEnabled] = useState(initialMasterEnabled);
  const [memories, setMemories] = useState<MemoryItem[]>(() => sortMemories(initialMemories));
  const [trashCount, setTrashCount] = useState(initialTrashCount);
  const [nowMs, setNowMs] = useState<number | null>(null);

  const [newContent, setNewContent] = useState('');
  const [newError, setNewError] = useState<string | null>(null);
  const [addPending, setAddPending] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editPendingId, setEditPendingId] = useState<string | null>(null);
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(() => new Set());

  const [masterPending, setMasterPending] = useState(false);
  const [clearPending, setClearPending] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<MemoryItem | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const aliveRef = useRef(true);
  const addRef = useRef(false);
  const masterRef = useRef(false);
  const itemPendingRef = useRef<Set<string>>(new Set());
  const editPendingRef = useRef(false);
  const deleteRef = useRef(false);
  const clearRef = useRef(false);
  const newInputRef = useRef<HTMLTextAreaElement>(null);
  const editInputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    aliveRef.current = true;
    const kickoff = setTimeout(() => setNowMs(Date.now()), 0);
    const timer = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => {
      aliveRef.current = false;
      clearTimeout(kickoff);
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!editingId) {
      return;
    }
    const textarea = editInputRef.current;
    if (textarea) {
      textarea.focus();
      const end = textarea.value.length;
      try {
        textarea.setSelectionRange(end, end);
      } catch {
        // Selection is best-effort for browsers that reject it on hidden fields.
      }
    }
  }, [editingId]);

  function errorText(caught: unknown, fallback: string): string {
    return getApiErrorMessage(caught, fallback);
  }

  function markItemPending(id: string, pending: boolean) {
    if (pending) {
      itemPendingRef.current.add(id);
    } else {
      itemPendingRef.current.delete(id);
    }
    if (aliveRef.current) {
      setPendingIds(new Set(itemPendingRef.current));
    }
  }

  async function toggleMaster() {
    if (masterRef.current) return;
    const next = !masterEnabled;
    masterRef.current = true;
    setMasterPending(true);
    setActionError(null);
    try {
      const payload = await apiRequest<unknown>('/api/v1/memory-settings', {
        method: 'PATCH',
        body: { enabled: next },
      });
      const savedEnabled = parseMemoryMasterEnabled(payload);
      if (!aliveRef.current) return;
      setMasterEnabled(savedEnabled);
      showToast(memoryMasterToast(savedEnabled), 'success');
    } catch (caught) {
      if (!aliveRef.current) return;
      const message = errorText(caught, '更新记忆开关失败，请稍后重试');
      setActionError(message);
      showToast(message, 'error');
    } finally {
      masterRef.current = false;
      if (aliveRef.current) setMasterPending(false);
    }
  }

  function fillTemplate(value: string) {
    if (addPending) return;
    setNewContent(value);
    setNewError(null);
    const input = newInputRef.current;
    if (input) {
      input.focus();
      const end = input.value.length;
      try {
        input.setSelectionRange(end, end);
      } catch {
        // Selection is best-effort for browsers that reject it.
      }
    }
  }

  async function addMemory() {
    if (addRef.current) return;
    const validation = validateMemoryContent(newContent, 'add');
    if (!validation.ok) {
      setNewError(validation.message);
      showToast(validation.message, 'error');
      newInputRef.current?.focus();
      return;
    }
    addRef.current = true;
    setAddPending(true);
    setNewError(null);
    setActionError(null);
    try {
      const payload = await apiRequest<unknown>('/api/v1/memories', {
        method: 'POST',
        body: { content: validation.content },
      });
      const created = parseMemoryItem(payload);
      if (!created) throw new Error('malformed memory response');
      if (!aliveRef.current) return;
      setMemories((current) => upsertMemoryItem(current, created));
      setNewContent('');
      setNewError(null);
      showToast('已加入长期记忆', 'success');
    } catch (caught) {
      if (!aliveRef.current) return;
      const message = errorText(caught, '保存记忆失败，请稍后重试');
      setNewError(message);
      setActionError(message);
      showToast(message, 'error');
    } finally {
      addRef.current = false;
      if (aliveRef.current) setAddPending(false);
    }
  }

  async function toggleMemory(item: MemoryItem) {
    if (
      itemPendingRef.current.has(item.id) ||
      clearRef.current ||
      addRef.current ||
      editPendingRef.current
    ) {
      return;
    }
    markItemPending(item.id, true);
    setActionError(null);
    try {
      const payload = await apiRequest<unknown>(`/api/v1/memories/${item.id}`, {
        method: 'PATCH',
        body: { enabled: !item.enabled },
      });
      const updated = parseMemoryItem(payload);
      if (!updated) throw new Error('malformed memory response');
      if (!aliveRef.current) return;
      setMemories((current) => replaceMemoryItem(current, updated));
      showToast(updated.enabled ? '记忆已启用' : '记忆已停用', 'success');
    } catch (caught) {
      if (!aliveRef.current) return;
      const message = errorText(caught, '更新记忆失败，请稍后重试');
      setActionError(message);
      showToast(message, 'error');
    } finally {
      markItemPending(item.id, false);
    }
  }

  function startEdit(item: MemoryItem) {
    if (
      itemPendingRef.current.has(item.id) ||
      clearRef.current ||
      addRef.current ||
      editPendingRef.current
    ) {
      return;
    }
    setEditingId(item.id);
    setEditDraft(item.content);
    setEditError(null);
    setActionError(null);
  }

  function cancelEdit() {
    if (editPendingRef.current) return;
    setEditingId(null);
    setEditDraft('');
    setEditError(null);
  }

  async function saveEdit(item: MemoryItem) {
    if (editPendingRef.current) return;
    const validation = validateMemoryContent(editDraft, 'edit');
    if (!validation.ok) {
      setEditError(validation.message);
      showToast(validation.message, 'error');
      editInputRef.current?.focus();
      return;
    }
    editPendingRef.current = true;
    setEditPendingId(item.id);
    setEditError(null);
    setActionError(null);
    try {
      const payload = await apiRequest<unknown>(`/api/v1/memories/${item.id}`, {
        method: 'PATCH',
        body: { content: validation.content },
      });
      const updated = parseMemoryItem(payload);
      if (!updated) throw new Error('malformed memory response');
      if (!aliveRef.current) return;
      setMemories((current) => replaceMemoryItem(current, updated));
      setEditingId(null);
      setEditDraft('');
      setEditError(null);
      showToast('记忆已更新', 'success');
    } catch (caught) {
      if (!aliveRef.current) return;
      const message = errorText(caught, '更新记忆失败，请稍后重试');
      setEditError(message);
      setActionError(message);
      showToast(message, 'error');
    } finally {
      editPendingRef.current = false;
      if (aliveRef.current) setEditPendingId(null);
    }
  }

  function requestDelete(item: MemoryItem) {
    if (itemPendingRef.current.has(item.id) || clearRef.current || editPendingRef.current) {
      return;
    }
    setDeleteTarget(item);
    setDeleteError(null);
    setActionError(null);
  }

  async function confirmDelete() {
    if (!deleteTarget || deleteRef.current) return;
    const target = deleteTarget;
    deleteRef.current = true;
    setDeletePending(true);
    setDeleteError(null);
    setActionError(null);
    try {
      await apiRequest<void>(`/api/v1/memories/${target.id}`, { method: 'DELETE' });
      if (!aliveRef.current) return;
      setMemories((current) => removeMemoryItems(current, new Set([target.id])));
      setTrashCount((current) => current + 1);
      if (editingId === target.id) {
        setEditingId(null);
        setEditDraft('');
        setEditError(null);
      }
      setDeleteTarget(null);
      showToast('记忆已移入回收站', 'success');
    } catch (caught) {
      if (!aliveRef.current) return;
      const message = errorText(caught, '删除记忆失败，请稍后重试');
      setDeleteError(message);
      setActionError(message);
      showToast(message, 'error');
    } finally {
      deleteRef.current = false;
      if (aliveRef.current) setDeletePending(false);
    }
  }

  function requestClearAll() {
    if (clearRef.current || memories.length === 0) return;
    setClearOpen(true);
    setClearError(null);
    setActionError(null);
  }

  async function confirmClearAll() {
    if (clearRef.current) return;
    const ids = memories.map((item) => item.id);
    if (ids.length === 0) {
      setClearOpen(false);
      return;
    }
    clearRef.current = true;
    setClearPending(true);
    setClearError(null);
    setActionError(null);
    const removed = new Set<string>();
    let firstFailure = '';
    try {
      for (const id of ids) {
        if (!aliveRef.current) break;
        try {
          await apiRequest<void>(`/api/v1/memories/${id}`, { method: 'DELETE' });
          removed.add(id);
        } catch (caught) {
          if (!firstFailure) {
            firstFailure = errorText(caught, '删除记忆失败，请稍后重试');
          }
        }
      }
      if (!aliveRef.current) return;
      if (removed.size > 0) {
        setMemories((current) => removeMemoryItems(current, removed));
        setTrashCount((current) => current + removed.size);
        if (editingId && removed.has(editingId)) {
          setEditingId(null);
          setEditDraft('');
          setEditError(null);
        }
      }
      if (removed.size === ids.length) {
        setClearOpen(false);
        showToast('已清空全部记忆', 'success');
      } else {
        const remaining = ids.length - removed.size;
        const message = `已删除 ${removed.size} 条，仍有 ${remaining} 条未能删除：${firstFailure}`;
        setClearError(message);
        setActionError(message);
        showToast('部分记忆删除失败，请稍后重试', 'error');
      }
    } finally {
      clearRef.current = false;
      if (aliveRef.current) setClearPending(false);
    }
  }

  const summary = memorySummaryText(memories, masterEnabled);
  const masterDescription = memoryMasterDescription(masterEnabled);

  return (
    <div className="page-shell fg-ai-page-shell">
      <div className="page-shell__panel">
        <div className="page rag-settings-page rag-memory-page">
          <div className="rag-settings-top">
            <div className="rag-settings-topin">
              <div className="rag-settings-avatar" aria-hidden="true">
                <Icon name="settings" size={20} />
              </div>
              <div className="rag-settings-titletxt">
                <h1>设置</h1>
                <p>管理界面偏好、长期记忆与本地数据</p>
              </div>
            </div>
          </div>

          <div className="rag-settings-scroll">
            <div className="rag-settings-wrap">
              <div className="rag-settings-layout">
                <aside className="rag-settings-nav" aria-label="设置分区">
                  <div className="rag-settings-navgroup">
                    <div className="rag-settings-navlabel">偏好</div>
                    <Link className="rag-settings-navitem" href="/settings/general">
                      <Icon name="sliders" size={16} />
                      <span className="rag-settings-navtext">
                        <span className="rag-settings-navlong">通用</span>
                        <span className="rag-settings-navshort">通用</span>
                      </span>
                    </Link>
                    <Link
                      className="rag-settings-navitem on"
                      href="/settings/memory"
                      aria-current="page"
                    >
                      <Icon name="brain" size={16} />
                      <span className="rag-settings-navtext">
                        <span className="rag-settings-navlong">长期记忆</span>
                        <span className="rag-settings-navshort">长期记忆</span>
                      </span>
                      {memories.length > 0 ? (
                        <span className="rag-settings-navbadge">{memories.length}</span>
                      ) : null}
                    </Link>
                  </div>
                  <div className="rag-settings-navgroup">
                    <div className="rag-settings-navlabel">数据</div>
                    <Link className="rag-settings-navitem" href="/settings/data">
                      <Icon name="database" size={16} />
                      <span className="rag-settings-navtext">
                        <span className="rag-settings-navlong">数据与回收站</span>
                        <span className="rag-settings-navshort">回收站</span>
                      </span>
                      {trashCount > 0 ? (
                        <span className="rag-settings-navbadge">{trashCount}</span>
                      ) : null}
                    </Link>
                  </div>
                </aside>

                <main className="rag-settings-main rag-memory-main">
                  {actionError ? (
                    <span className="rag-sr" role="alert">
                      {actionError}
                    </span>
                  ) : null}

                  <div className="rag-settings-head">
                    <div>
                      <div className="rag-settings-eyebrow">AI 个性化</div>
                      <h2>长期记忆</h2>
                      <p>记录关于你的背景与稳定偏好；开启后，AI 会在对话中把它们作为背景参考。</p>
                    </div>
                    <span className="rag-memory-pill">{summary}</span>
                  </div>

                  <section
                    className="rag-memory-card rag-memory-topcard"
                    aria-label="长期记忆总开关"
                  >
                    <div className="rag-memory-toptitle">
                      <b>在对话中参考记忆</b>
                      <p>{masterDescription}</p>
                    </div>
                    <button
                      type="button"
                      className={`rag-memory-switch rag-memory-topswitch${masterEnabled ? ' on' : ''}`}
                      role="switch"
                      aria-checked={masterEnabled}
                      aria-label="在对话中参考记忆"
                      disabled={masterPending}
                      onClick={() => void toggleMaster()}
                    >
                      <span />
                    </button>
                  </section>

                  <section className="rag-memory-card" aria-label="新增记忆">
                    <div className="rag-memory-blockhead">
                      <div>
                        <h3>新增记忆</h3>
                        <p>
                          记忆用于记录关于你的背景与稳定偏好；必须每次执行的回答规则由系统统一约束。
                        </p>
                      </div>
                    </div>
                    <textarea
                      ref={newInputRef}
                      className="rag-memory-ta"
                      aria-label="新增记忆内容"
                      aria-invalid={Boolean(newError)}
                      aria-describedby={newError ? 'rag-memory-new-error' : undefined}
                      title={`最多 ${MEMORY_CONTENT_MAX_LENGTH} 个字符`}
                      placeholder="写下关于你的背景或稳定偏好…"
                      value={newContent}
                      disabled={addPending}
                      onChange={(event) => {
                        setNewContent(event.target.value);
                        setNewError(null);
                      }}
                    />
                    {newError ? (
                      <p id="rag-memory-new-error" className="rag-memory-error" role="alert">
                        {newError}
                      </p>
                    ) : null}
                    <div className="rag-memory-foot">
                      <div className="rag-memory-chips">
                        <span>推荐</span>
                        {MEMORY_QUICK_TEMPLATES.map((template) => (
                          <button
                            key={template.label}
                            type="button"
                            title={`填入：${template.value}`}
                            disabled={addPending}
                            onClick={() => fillTemplate(template.value)}
                          >
                            {template.label}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        disabled={addPending}
                        onClick={() => void addMemory()}
                      >
                        {addPending ? '保存中…' : '保存记忆'}
                      </button>
                    </div>
                  </section>

                  <section className="rag-memory-card" aria-label="记忆列表">
                    <div className="rag-memory-blockhead">
                      <div>
                        <h3>记忆列表</h3>
                        <p>可随时编辑、停用或删除；停用后立即失效。清空记忆不影响对话记录。</p>
                      </div>
                      <div className="rag-memory-blockacts">
                        <span className="rag-memory-pill">{memories.length} 条</span>
                        {memories.length > 0 ? (
                          <button
                            type="button"
                            className="btn rag-memory-clear"
                            disabled={clearPending}
                            onClick={requestClearAll}
                          >
                            清空全部
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {memories.length === 0 ? (
                      <div className="rag-memory-empty">
                        <span className="ico">
                          <Icon name="brain" size={20} />
                        </span>
                        <b>还没有长期记忆</b>
                        <span>添加后，连接模型服务即可在回答中参考这些内容。</span>
                      </div>
                    ) : (
                      <div className="rag-memory-list">
                        {memories.map((item) => {
                          const isEditing = editingId === item.id;
                          const itemPending = pendingIds.has(item.id);
                          const rowDisabled = itemPending || clearPending || editPendingId !== null;
                          return (
                            <div
                              key={item.id}
                              className={`rag-memory-row${item.enabled ? '' : ' off'}`}
                            >
                              {isEditing ? (
                                <div className="rag-memory-main">
                                  <textarea
                                    ref={editInputRef}
                                    className="rag-memory-ta rag-memory-ta-edit"
                                    aria-label="编辑记忆内容"
                                    aria-invalid={Boolean(editError)}
                                    aria-describedby={
                                      editError ? 'rag-memory-edit-error' : undefined
                                    }
                                    title={`最多 ${MEMORY_CONTENT_MAX_LENGTH} 个字符`}
                                    value={editDraft}
                                    disabled={editPendingId === item.id}
                                    onChange={(event) => {
                                      setEditDraft(event.target.value);
                                      setEditError(null);
                                    }}
                                  />
                                  {editError ? (
                                    <p
                                      id="rag-memory-edit-error"
                                      className="rag-memory-error"
                                      role="alert"
                                    >
                                      {editError}
                                    </p>
                                  ) : null}
                                  <div className="rag-memory-editacts">
                                    <button
                                      type="button"
                                      className="btn"
                                      disabled={editPendingId === item.id}
                                      onClick={cancelEdit}
                                    >
                                      取消
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-primary"
                                      disabled={editPendingId === item.id}
                                      onClick={() => void saveEdit(item)}
                                    >
                                      {editPendingId === item.id ? '保存中…' : '保存'}
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <>
                                  <div className="rag-memory-main">
                                    <div className="rag-memory-text">{item.content}</div>
                                    <div className="rag-memory-meta">
                                      <span
                                        className={`rag-memory-dot${item.enabled ? '' : ' off'}`}
                                      />
                                      <span>{item.enabled ? '已启用' : '已停用'}</span>
                                      <span>·</span>
                                      <span>
                                        {nowMs === null
                                          ? ''
                                          : formatMemoryRelativeTime(item.created_at, nowMs)}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="rag-memory-acts">
                                    <button
                                      type="button"
                                      className={`rag-memory-switch rag-memory-sw${item.enabled ? ' on' : ''}`}
                                      role="switch"
                                      aria-checked={item.enabled}
                                      aria-label={item.enabled ? '停用记忆' : '启用记忆'}
                                      disabled={rowDisabled}
                                      onClick={() => void toggleMemory(item)}
                                    >
                                      <span />
                                    </button>
                                    <button
                                      type="button"
                                      className="btn"
                                      disabled={rowDisabled || addPending}
                                      onClick={() => startEdit(item)}
                                    >
                                      编辑
                                    </button>
                                    <button
                                      type="button"
                                      className="btn rag-memory-danger"
                                      disabled={rowDisabled || addPending}
                                      onClick={() => requestDelete(item)}
                                    >
                                      删除
                                    </button>
                                  </div>
                                </>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                </main>
              </div>
            </div>
          </div>

          <ConfirmDialog
            open={Boolean(deleteTarget)}
            title="删除记忆"
            description="确定删除这条长期记忆吗？"
            confirmLabel="删除"
            danger
            busy={deletePending}
            onConfirm={() => void confirmDelete()}
            onCancel={() => {
              if (deletePending) return;
              setDeleteTarget(null);
              setDeleteError(null);
            }}
          >
            <p className="rag-memory-warn">删除后将移入回收站，可在「数据与回收站」中恢复。</p>
            {deleteError ? (
              <p className="rag-memory-error" role="alert">
                {deleteError}
              </p>
            ) : null}
          </ConfirmDialog>

          <ConfirmDialog
            open={clearOpen}
            title="清空全部记忆"
            description={`确定清空全部 ${memories.length} 条长期记忆吗？`}
            confirmLabel="清空全部"
            danger
            busy={clearPending}
            onConfirm={() => void confirmClearAll()}
            onCancel={() => {
              if (clearPending) return;
              setClearOpen(false);
              setClearError(null);
            }}
          >
            <p className="rag-memory-warn">
              仅删除记忆，不影响对话记录、知识库和其他数据；删除后会移入回收站，可在「数据与回收站」中恢复。
            </p>
            {clearError ? (
              <p className="rag-memory-error" role="alert">
                {clearError}
              </p>
            ) : null}
          </ConfirmDialog>
        </div>
      </div>
    </div>
  );
}
