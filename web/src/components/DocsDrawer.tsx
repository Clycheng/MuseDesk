import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, BookOpen, Check, Code2, Copy, Eye, FileText, Loader2, Pin, Plus, X } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { AppleSelect } from '@/components/AppleSelect';
import { DocumentPreviewFrame } from '@/components/DocumentPreviewFrame';
import type { DocReaderState, SharedDoc, WorkspaceInfo } from '@/types/musedesk';

function sourceLabel(src: string): string {
  const labels: Record<string, string> = {
    antigravity: 'Antigravity',
    claude: 'Claude',
    codex: 'Codex',
    musedesk: 'MuseDesk',
    workspace: '仓库文档',
  };
  return labels[src] ?? src;
}

export function DocsDrawer({
  open,
  onClose,
  workspaces,
  activeWorkspaceId,
  docs,
  reader,
  isNonOwner = false,
  onRead,
  onClearReader,
  onPin,
  onSave,
  onOpenLocalFile,
}: {
  open: boolean;
  onClose: () => void;
  workspaces: WorkspaceInfo[];
  activeWorkspaceId: string;
  docs: SharedDoc[];
  reader: DocReaderState;
  isNonOwner?: boolean;
  onRead: (docId: string) => void;
  onClearReader: () => void;
  onPin: (docId: string, pinned: boolean) => void;
  onSave: (workspaceId: string, title: string, content: string, pinned: boolean) => boolean;
  onOpenLocalFile?: (localPath: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const resolveDefaultWsId = (id: string) =>
    !id || id === 'all' || id === '__general__' ? 'ws_shared' : id;
  const [wsId, setWsId] = useState(resolveDefaultWsId(activeWorkspaceId));
  const [pinned, setPinned] = useState(true);
  const [copiedPath, setCopiedPath] = useState(false);
  const [rawView, setRawView] = useState(false);
  const [wideMode, setWideMode] = useState(false);
  const readerWorkspaceRoot = useMemo(
    () => workspaces.find((w) => w.id === reader.doc?.workspaceId)?.rootPath,
    [workspaces, reader.doc?.workspaceId],
  );

  useEffect(() => {
    setRawView(false);
  }, [reader.docId]);

  useEffect(() => {
    if (!open) {
      setCreating(false);
      onClearReader();
      return;
    }
    setWsId(resolveDefaultWsId(activeWorkspaceId));
    if (typeof document === 'undefined') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const visibleDocs = useMemo(() => {
    if (!activeWorkspaceId || activeWorkspaceId === 'all') return docs;
    if (activeWorkspaceId === '__general__' || activeWorkspaceId === 'ws_shared') {
      return docs.filter((d) => !d.workspaceId || d.workspaceId === '__general__' || d.workspaceId === 'ws_shared');
    }
    return docs.filter((d) => d.workspaceId === activeWorkspaceId);
  }, [docs, activeWorkspaceId]);

  const handleSave = () => {
    if (!title.trim() || !content.trim()) return;
    if (onSave(wsId, title.trim(), content.trim(), pinned)) {
      setTitle('');
      setContent('');
      setCreating(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          className="fixed inset-0 z-50 bg-black/25 backdrop-blur-md"
        >
          <motion.div
            initial={{ x: '105%' }}
            animate={{ x: 0 }}
            exit={{ x: '105%' }}
            transition={APPLE_SPRING}
            className={`absolute top-3 right-3 bottom-3 flex flex-col overflow-hidden rounded-[26px] bg-[var(--surface-solid)] shadow-[0_32px_70px_-16px_rgba(0,0,0,0.3)] ring-1 ring-black/5 transition-[width] duration-200 dark:ring-white/10 ${
              reader.docId
                ? wideMode
                  ? 'w-[min(1080px,calc(100%-24px))]'
                  : 'w-[min(760px,calc(100%-24px))]'
                : 'w-[min(480px,calc(100%-24px))]'
            }`}
          >
            {/* Header */}
            <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-2">
                {reader.docId ? (
                  <button
                    type="button"
                    onClick={onClearReader}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] hover:bg-[var(--fill-strong)]"
                    aria-label="返回列表"
                  >
                    <ArrowLeft size={15} />
                  </button>
                ) : (
                  <BookOpen size={18} className="text-[var(--accent)]" />
                )}
                <span className="truncate text-[16.5px] font-semibold tracking-tight">
                  {reader.doc ? reader.doc.title : creating ? '新建共享文档' : '三引擎共享文档'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {!reader.docId && !creating && (
                  <button
                    type="button"
                    onClick={() => setCreating(true)}
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white"
                  >
                    <Plus size={14} /> 新建
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="关闭"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)]"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4">
              {creating ? (
                <div className="space-y-3.5">
                  <p className="text-xs leading-relaxed text-[var(--ink-2)]">
                    {isNonOwner
                      ? '文档会保存在当前工作空间的专属共享文档库中，空间内 AI 员工都能直接读取。'
                      : (<>文档会保存在本机 <code className="font-mono">~/.musedesk/data/workspaces/</code>（不污染你的 Git 仓库），Claude、Codex 与Antigravity三个引擎都能直接读取。</>)}
                  </p>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">标题</label>
                    <input
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="例如：架构规范 / 发布检查清单"
                      className="h-10 w-full rounded-xl bg-[var(--fill-2)] px-3 text-sm outline-none focus:ring-2 focus:ring-[var(--accent)]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">归属项目</label>
                    <AppleSelect
                      value={wsId}
                      onChange={setWsId}
                      ariaLabel="归属项目"
                      size="md"
                      options={[
                        { value: 'ws_shared', label: '通用空间文档', description: '仅通用空间可见' },
                        ...workspaces
                          .filter((w) => w.id !== 'ws_shared')
                          .map((w) => ({ value: w.id, label: w.name })),
                      ]}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-[var(--ink-2)]">Markdown 内容</label>
                    <textarea
                      rows={10}
                      value={content}
                      onChange={(e) => setContent(e.target.value)}
                      placeholder="# 项目约定&#10;- 后端使用 Go + Gin&#10;- 前端使用 React 19 + Tailwind"
                      className="w-full rounded-xl bg-[var(--fill-2)] p-3 font-mono text-xs leading-relaxed outline-none focus:ring-2 focus:ring-[var(--accent)]"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
                    <input
                      type="checkbox"
                      checked={pinned}
                      onChange={(e) => setPinned(e.target.checked)}
                      className="rounded"
                    />
                    钉选为共享上下文（切引擎或建新会话时自动注入）
                  </label>
                  <div className="flex gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setCreating(false)}
                      className="h-9.5 flex-1 rounded-full bg-[var(--fill)] text-xs font-semibold"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      disabled={!title.trim() || !content.trim()}
                      onClick={handleSave}
                      className="h-9.5 flex-1 rounded-full bg-[var(--accent)] text-xs font-semibold text-white disabled:opacity-45"
                    >
                      保存并共享给三引擎
                    </button>
                  </div>
                </div>
              ) : reader.docId ? (
                reader.loading ? (
                  <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--ink-2)]">
                    <Loader2 size={16} className="animate-spin text-[var(--accent)]" />
                    正在读取文档…
                  </div>
                ) : reader.error ? (
                  <div className="rounded-2xl bg-red-500/10 p-4 text-xs text-red-500">{reader.error}</div>
                ) : (
                  <div className="space-y-3">
                    {reader.doc && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[var(--fill-2)] px-3.5 py-2.5 text-xs">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-[var(--ink-2)]">
                            来源：{sourceLabel(reader.doc.sourceEngine)}
                            {reader.doc.workspaceName ? ` · ${reader.doc.workspaceName}` : ''}
                          </div>
                          {!isNonOwner && (
                            <div data-testid="doc-reader-physical-path" className="truncate font-mono text-[11px] text-[var(--ink-3)]">
                              {reader.doc.mirrorPath || reader.doc.sourcePath}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <div className="inline-flex rounded-full bg-[var(--fill)] p-0.5">
                            <button
                              type="button"
                              onClick={() => setRawView(false)}
                              className={`inline-flex h-6.5 items-center gap-1 rounded-full px-2 text-[11px] font-semibold transition ${!rawView ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
                            >
                              <Eye size={11} />
                              预览
                            </button>
                            <button
                              type="button"
                              onClick={() => setRawView(true)}
                              className={`inline-flex h-6.5 items-center gap-1 rounded-full px-2 text-[11px] font-semibold transition ${rawView ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
                            >
                              <Code2 size={11} />
                              源码
                            </button>
                          </div>
                          {!isNonOwner && (
                            <button
                              type="button"
                              data-testid="doc-copy-path-btn"
                              onClick={() => {
                                const p = reader.doc?.mirrorPath || reader.doc?.sourcePath || '';
                                navigator.clipboard?.writeText(p).catch(() => {});
                                setCopiedPath(true);
                                window.setTimeout(() => setCopiedPath(false), 1500);
                              }}
                              className="inline-flex h-7.5 items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 text-[11px] font-semibold"
                            >
                              {copiedPath ? <Check size={12} /> : <Copy size={12} />}
                              {copiedPath ? '已复制路径' : '复制路径'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onPin(reader.doc!.id, !reader.doc!.pinned)}
                            className={`inline-flex h-7.5 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold ${
                              reader.doc.pinned
                                ? 'bg-[var(--accent)] text-white'
                                : 'bg-[var(--fill)] text-[var(--ink-2)]'
                            }`}
                          >
                            <Pin size={12} />
                            {reader.doc.pinned ? '已钉选共享' : '钉选共享'}
                          </button>
                        </div>
                      </div>
                    )}
                    {rawView ? (
                      <pre className="overflow-x-auto rounded-2xl bg-[var(--fill-2)] p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-[var(--ink)]">
                        {reader.content}
                      </pre>
                    ) : (
                      <DocumentPreviewFrame
                        content={reader.content}
                        currentFilePath={isNonOwner ? undefined : reader.doc?.sourcePath || reader.doc?.mirrorPath}
                        workspaceRoot={isNonOwner ? undefined : readerWorkspaceRoot}
                        onOpenLocalFile={isNonOwner ? undefined : onOpenLocalFile}
                        wide={wideMode}
                        onWideChange={setWideMode}
                      />
                    )}
                  </div>
                )
              ) : (
                <div className="space-y-3">
                  <p className="text-xs leading-relaxed text-[var(--ink-2)]">
                    已汇总本机三端与仓库中的方案、架构及计划文档。点击图钉「钉选」后，Claude、Codex 与Antigravity在切换引擎或协作时会自动共享这些文档。
                  </p>

                  {visibleDocs.length === 0 ? (
                    <div className="rounded-2xl bg-[var(--fill-2)] p-6 text-center text-xs text-[var(--ink-3)]">
                      暂无共享文档。点击右上角「新建」即可创建一份三引擎都能直接读取的 Markdown 规范或笔记。
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {visibleDocs.map((d) => (
                        <div
                          key={d.id}
                          className={`group rounded-2xl p-3.5 transition ${
                            d.pinned
                              ? 'bg-[var(--accent-soft)]/70 ring-1 ring-[var(--accent)]/30'
                              : 'bg-[var(--fill-2)] hover:bg-[var(--fill)]'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <button
                              type="button"
                              onClick={() => onRead(d.id)}
                              className="min-w-0 flex-1 text-left"
                            >
                              <div className="flex items-center gap-1.5">
                                <FileText size={14} className="shrink-0 text-[var(--accent)]" />
                                <span className="truncate text-[13.5px] font-semibold">{d.title}</span>
                              </div>
                              {(isNonOwner ? d.summary : d.summary || d.sourcePath) && (
                                <div data-testid={`doc-list-subtitle-${d.id}`} className="mt-1 line-clamp-2 text-xs text-[var(--ink-2)]">
                                  {isNonOwner ? d.summary : d.summary || d.sourcePath}
                                </div>
                              )}
                              <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-[var(--ink-3)]">
                                <span className="rounded-full bg-[var(--surface-solid)] px-2 py-0.5 font-medium">
                                  {sourceLabel(d.sourceEngine)}
                                </span>
                                {d.workspaceName && <span>{d.workspaceName}</span>}
                                {d.pinned && (
                                  <span className="font-semibold text-[var(--accent)]">· 三引擎自动共享</span>
                                )}
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => onPin(d.id, !d.pinned)}
                              title={d.pinned ? '取消钉选' : '钉选为三引擎共享上下文'}
                              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
                                d.pinned
                                  ? 'bg-[var(--accent)] text-white'
                                  : 'bg-[var(--surface-solid)] text-[var(--ink-3)] hover:text-[var(--accent)]'
                              }`}
                            >
                              <Pin size={14} />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
