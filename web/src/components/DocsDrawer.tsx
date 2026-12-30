import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, BookOpen, Plus, X } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import type { DocReaderState, SharedDoc, WorkspaceInfo } from '@/types/musedesk';
import { renderDocsDrawerCreateForm, renderDocsDrawerList } from './DocsDrawerListAndForm';
import { renderDocsDrawerReaderPane } from './DocsDrawerReaderPane';

export interface DocsDrawerProps {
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
}

const resolveDefaultWsId = (id: string) => (!id || id === 'all' || id === '__general__' ? 'ws_shared' : id);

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
}: DocsDrawerProps) {
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [wsId, setWsId] = useState(resolveDefaultWsId(activeWorkspaceId));
  const [pinned, setPinned] = useState(true);
  const [copiedPath, setCopiedPath] = useState(false);
  const [rawView, setRawView] = useState(false);
  const [wideMode, setWideMode] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCopiedTimer = () => {
    if (copiedTimerRef.current !== null) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };

  useEffect(() => () => clearCopiedTimer(), []);

  const readerWorkspaceRoot = useMemo(
    () => workspaces.find((w) => w.id === reader.doc?.workspaceId)?.rootPath,
    [workspaces, reader.doc?.workspaceId],
  );

  useEffect(() => {
    setRawView(false);
    clearCopiedTimer();
    setCopiedPath(false);
  }, [reader.docId]);

  useEffect(() => {
    if (!open) {
      clearCopiedTimer();
      setCopiedPath(false);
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

  const handleCopyPath = () => {
    const p = reader.doc?.mirrorPath || reader.doc?.sourcePath || '';
    navigator.clipboard?.writeText(p).catch(() => {});
    clearCopiedTimer();
    setCopiedPath(true);
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedPath(false);
    }, 1500);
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
              {creating
                ? renderDocsDrawerCreateForm({
                    isNonOwner,
                    workspaces,
                    title,
                    content,
                    wsId,
                    pinned,
                    onTitleChange: setTitle,
                    onContentChange: setContent,
                    onWsIdChange: setWsId,
                    onPinnedChange: setPinned,
                    onCancel: () => setCreating(false),
                    onSave: handleSave,
                  })
                : reader.docId
                  ? renderDocsDrawerReaderPane({
                      reader,
                      isNonOwner,
                      rawView,
                      wideMode,
                      copiedPath,
                      readerWorkspaceRoot,
                      onRawViewChange: setRawView,
                      onWideModeChange: setWideMode,
                      onCopyPath: handleCopyPath,
                      onPin,
                      onOpenLocalFile,
                    })
                  : renderDocsDrawerList({ visibleDocs, isNonOwner, onRead, onPin })}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
