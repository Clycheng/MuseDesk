import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Monitor,
  ShieldCheck,
  Smartphone,
  Table2,
  X,
} from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import {
  CSV_PREVIEW_MAX_ROWS,
  filterDelimitedRows,
  getFileVisualKind,
  isLocalImageExt,
  parseDelimitedText,
} from '@/lib/workspaceFiles';
import type { LocalFileViewerState } from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';
import { LocalFilePreviewBody } from './LocalFilePreviewBody';
import { classifyPreviewFile, formatBytes, formatDateTime, getFileVisualStyle, isRealLocalFilePath } from './localFsHelpers';

export interface LocalFilePreviewModalProps {
  viewer: LocalFileViewerState;
  onClose: () => void;
  uiMode?: UIMode;
  canCite?: boolean;
  onCiteFile?: (file: ReferencedLocalFile) => void;
  workspaceRoot?: string;
  onOpenLocalFile?: (localPath: string) => void;
}

export function LocalFilePreviewModal({
  viewer,
  onClose,
  uiMode = 'geek',
  canCite = false,
  onCiteFile,
  workspaceRoot,
  onOpenLocalFile,
}: LocalFilePreviewModalProps) {
  const { pick } = useT();
  const isSimple = uiMode === 'simple';
  const [copied, setCopied] = useState(false);
  const [viewMode, setViewMode] = useState<'preview' | 'source'>('preview');
  const [viewport, setViewport] = useState<'desktop' | 'mobile'>('desktop');
  const [expanded, setExpanded] = useState(false);
  const [tableQuery, setTableQuery] = useState('');
  const copyTimerRef = useRef<number | null>(null);

  const { extLower, isPDF, isVideo, isAudio, isHTML, isMarkdown, delimitedKind, officeInfo, canRender } =
    classifyPreviewFile(viewer);

  const parsedTable = useMemo(() => {
    if (!delimitedKind || !viewer.textContent) return null;
    return parseDelimitedText(viewer.textContent, delimitedKind === 'tsv' ? '\t' : ',');
  }, [delimitedKind, viewer.textContent]);

  const filteredTable = useMemo(() => {
    if (!parsedTable) return null;
    return filterDelimitedRows(parsedTable.rows, tableQuery, CSV_PREVIEW_MAX_ROWS);
  }, [parsedTable, tableQuery]);

  useEffect(() => {
    if (!viewer.open) return;
    setViewMode(isHTML || isMarkdown || Boolean(delimitedKind) ? 'preview' : 'source');
    setViewport('desktop');
    setExpanded(isHTML);
    setTableQuery('');
  }, [viewer.open, viewer.path, isHTML, isMarkdown, delimitedKind]);

  useEffect(() => {
    if (!viewer.open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [viewer.open, onClose]);

  useEffect(() => () => { if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current); }, []);

  const showRendered = canRender && viewMode === 'preview';
  const visualKind = getFileVisualKind(extLower || viewer.name);
  const { boxClass: headerBoxClass, Icon: HeaderIcon } = getFileVisualStyle(visualKind);
  const isRealLocalPath = isRealLocalFilePath(viewer.path);

  const handleCiteCurrent = () => {
    if (!onCiteFile || !viewer.path) return;
    onCiteFile({
      path: viewer.path,
      name: viewer.name,
      ext: extLower || undefined,
      size: viewer.size || undefined,
      isImage: isLocalImageExt(viewer.name),
    });
  };

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {viewer.open && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
          data-testid="local-file-preview-modal"
          className="fixed inset-0 z-[85] flex items-center justify-center bg-black/50 p-2 backdrop-blur-md sm:p-4"
        >
          <motion.div
            initial={{ opacity: 0, y: 18, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={APPLE_SPRING}
            className={`flex flex-col overflow-hidden rounded-[24px] bg-[var(--surface-solid)] shadow-[0_32px_80px_-16px_rgba(0,0,0,0.45)] ring-1 ring-black/8 transition-[width,max-width,height] duration-200 dark:ring-white/10 ${
              expanded ? 'h-[92vh] w-[96vw] max-w-[1640px]' : 'max-h-[88vh] w-full max-w-[900px]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--sep)] px-3.5 py-3 sm:px-5">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${headerBoxClass}`}>
                  <HeaderIcon size={17} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="max-w-[180px] truncate text-sm font-bold sm:max-w-[340px]">{viewer.name}</span>
                    {viewer.size > 0 && (
                      <span className="shrink-0 rounded-full bg-[var(--fill)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--ink-2)]">
                        {formatBytes(viewer.size)}
                      </span>
                    )}
                    {isSimple && viewer.modTimeMs ? (
                      <span className="hidden shrink-0 text-[11px] text-[var(--ink-3)] sm:inline">{formatDateTime(viewer.modTimeMs)}</span>
                    ) : null}
                  </div>
                  {!isSimple && (
                    <div data-testid="preview-modal-abs-path" className="max-w-[220px] truncate font-mono text-[11px] text-[var(--ink-3)] sm:max-w-[440px]" title={viewer.path}>
                      {viewer.path}
                    </div>
                  )}
                </div>
                <button
                  type="button" onClick={onClose} aria-label={pick('关闭', 'Close')}
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] sm:hidden"
                >
                  <X size={15} />
                </button>
              </div>

              <div className="flex max-w-full flex-wrap items-center gap-1.5">
                {canRender && (
                  <div className="inline-flex items-center rounded-full bg-[var(--fill)] p-0.5 ring-1 ring-black/5 dark:ring-white/8">
                    <button
                      type="button" data-testid="preview-mode-rendered" onClick={() => setViewMode('preview')}
                      className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition ${
                        viewMode === 'preview' ? 'bg-[var(--surface-solid)] text-[var(--accent)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      {delimitedKind ? <Table2 size={12} /> : <Eye size={12} />}
                      <span>{delimitedKind ? pick('表格预览', 'Table') : pick('渲染预览', 'Preview')}</span>
                    </button>
                    <button
                      type="button" data-testid="preview-mode-source" onClick={() => setViewMode('source')}
                      className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition ${
                        viewMode === 'source' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                      }`}
                    >
                      <Code2 size={12} />
                      <span>{pick('源码', 'Source')}</span>
                    </button>
                  </div>
                )}

                {showRendered && isHTML && (
                  <div className="hidden items-center rounded-full bg-[var(--fill)] p-0.5 ring-1 ring-black/5 sm:inline-flex dark:ring-white/8">
                    <button
                      type="button" onClick={() => setViewport('desktop')} title={pick('桌面宽度', 'Desktop width')}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${viewport === 'desktop' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'}`}
                    >
                      <Monitor size={13} />
                    </button>
                    <button
                      type="button" onClick={() => setViewport('mobile')} title={pick('手机宽度 (390px)', 'Mobile width (390px)')}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${viewport === 'mobile' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'}`}
                    >
                      <Smartphone size={13} />
                    </button>
                  </div>
                )}

                {(isHTML || isPDF || viewer.isText) && (
                  <button
                    type="button" onClick={() => setExpanded((v) => !v)}
                    title={expanded ? pick('还原窗口', 'Restore size') : pick('展开全屏', 'Expand view')}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
                  >
                    {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                  </button>
                )}

                {viewer.isText && viewer.textContent && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(viewer.textContent).catch(() => {});
                      setCopied(true);
                      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
                      copyTimerRef.current = window.setTimeout(() => { setCopied(false); copyTimerRef.current = null; }, 1500);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--fill)] px-3 text-xs font-semibold hover:bg-[var(--fill-strong)]"
                  >
                    {copied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                    <span className="hidden sm:inline">{copied ? pick('已复制', 'Copied') : pick('复制', 'Copy')}</span>
                  </button>
                )}

                {onCiteFile && isRealLocalPath && (
                  <button
                    type="button" data-testid="preview-modal-cite-btn" disabled={!canCite}
                    title={canCite ? pick('引用到对话', 'Cite in chat') : pick('请先选择一个对话', 'Select a conversation first')}
                    onClick={handleCiteCurrent}
                    className="inline-flex h-8 items-center gap-1 rounded-full bg-emerald-500/12 px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/20 disabled:opacity-45 dark:bg-emerald-500/18 dark:text-emerald-300"
                  >
                    <MessageSquarePlus size={12} />
                    <span className="hidden sm:inline">{pick('引用到对话', 'Cite in chat')}</span>
                    <span className="sm:hidden">{pick('引用', 'Cite')}</span>
                  </button>
                )}

                {viewer.dataUrl && (
                  <a href={viewer.dataUrl} download={viewer.name} className="inline-flex h-8 items-center gap-1 rounded-full bg-[var(--accent)] px-3.5 text-xs font-semibold text-white hover:brightness-110">
                    <Download size={12} />
                    <span>{pick('下载', 'Download')}</span>
                  </a>
                )}

                <button
                  type="button" onClick={onClose} aria-label={pick('关闭', 'Close')}
                  className="hidden h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] sm:inline-flex"
                >
                  <X size={15} />
                </button>
              </div>
            </div>

            <div className={`min-h-0 flex-1 overflow-auto ${showRendered && isHTML ? 'flex justify-center bg-[var(--fill-2)]/70 p-2.5 sm:p-4' : 'p-4 sm:p-5'}`}>
              <LocalFilePreviewBody
                viewer={viewer} showRendered={showRendered} isHTML={isHTML} isMarkdown={isMarkdown} isPDF={isPDF}
                isVideo={isVideo} isAudio={isAudio} delimitedKind={delimitedKind} officeInfo={officeInfo}
                parsedTable={parsedTable} filteredTable={filteredTable} tableQuery={tableQuery} onChangeTableQuery={setTableQuery}
                viewport={viewport} expanded={expanded} onExpandedChange={setExpanded} headerBoxClass={headerBoxClass}
                HeaderIcon={HeaderIcon} isRealLocalPath={isRealLocalPath} canCite={canCite} hasCiteHandler={Boolean(onCiteFile)}
                onCiteCurrent={handleCiteCurrent} workspaceRoot={workspaceRoot} onOpenLocalFile={onOpenLocalFile}
              />
            </div>

            <div className="flex items-center justify-center gap-1.5 border-t border-[var(--sep)] bg-[var(--fill-2)]/40 px-4 py-2 text-[11px] text-[var(--ink-3)]">
              <ShieldCheck size={12} className="shrink-0 text-emerald-500" />
              <span>
                {showRendered && isHTML
                  ? pick('安全沙箱隔离渲染（禁止访问工作台 Cookie 与本地凭证）· 云端 0 存储', 'Rendered inside isolated sandbox (no access to cookies or local credentials) · Zero cloud storage')
                  : pick('仅按需读取非敏感文件，已自动拦截 .env / .ssh / 私钥等凭证路径', 'On-demand read only — .env, .ssh, and private keys are blocked automatically')}
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
