import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ShieldCheck } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import {
  CSV_PREVIEW_MAX_ROWS,
  filterDelimitedRows,
  getFileVisualKind,
  parseDelimitedText,
} from '@/lib/workspaceFiles';
import type { LocalFileViewerState } from '@/stores/useWorkspaceStore';
import type { ReferencedLocalFile } from '@/types/musedesk';
import { LocalFilePreviewBody } from './LocalFilePreviewBody';
import { LocalFilePreviewHeader } from './LocalFilePreviewHeader';
import {
  buildCitedLocalFile,
  canExpandPreviewModal,
  derivePreviewInitialState,
  resolveDelimitedSeparator,
  shouldShowSandboxNotice,
} from './localFilePreviewHelpers';
import { classifyPreviewFile, getFileVisualStyle, isRealLocalFilePath } from './localFsHelpers';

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
    const sep = resolveDelimitedSeparator(delimitedKind);
    if (!sep || !viewer.textContent) return null;
    return parseDelimitedText(viewer.textContent, sep);
  }, [delimitedKind, viewer.textContent]);

  const filteredTable = useMemo(() => {
    if (!parsedTable) return null;
    return filterDelimitedRows(parsedTable.rows, tableQuery, CSV_PREVIEW_MAX_ROWS);
  }, [parsedTable, tableQuery]);

  useEffect(() => {
    if (!viewer.open) return;
    const init = derivePreviewInitialState({ isHTML, isMarkdown, delimitedKind });
    setViewMode(init.viewMode);
    setViewport(init.viewport);
    setExpanded(init.expanded);
    setTableQuery(init.tableQuery);
  }, [viewer.open, viewer.path, isHTML, isMarkdown, delimitedKind]);

  useEffect(() => {
    if (!viewer.open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [viewer.open, onClose]);

  useEffect(() => () => { if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current); }, []);

  const showRendered = canRender && viewMode === 'preview';
  const showSandbox = shouldShowSandboxNotice(showRendered, isHTML);
  const visualKind = getFileVisualKind(extLower || viewer.name);
  const { boxClass: headerBoxClass, Icon: HeaderIcon } = getFileVisualStyle(visualKind);
  const isRealLocalPath = isRealLocalFilePath(viewer.path);

  const handleCopyText = () => {
    navigator.clipboard?.writeText(viewer.textContent).catch(() => {});
    setCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => { setCopied(false); copyTimerRef.current = null; }, 1500);
  };

  const handleCiteCurrent = () => {
    if (!onCiteFile) return;
    const cited = buildCitedLocalFile(viewer, extLower);
    if (cited) onCiteFile(cited);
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
            <LocalFilePreviewHeader
              viewer={viewer} isSimple={isSimple} headerBoxClass={headerBoxClass} HeaderIcon={HeaderIcon}
              canRender={canRender} showRendered={showRendered} isHTML={isHTML} delimitedKind={delimitedKind}
              canExpand={canExpandPreviewModal({ isHTML, isPDF, isText: viewer.isText })}
              viewMode={viewMode} viewport={viewport} expanded={expanded} copied={copied} canCite={canCite}
              showCiteButton={Boolean(onCiteFile && isRealLocalPath)}
              onChangeViewMode={setViewMode} onChangeViewport={setViewport} onToggleExpanded={() => setExpanded((v) => !v)}
              onCopyText={handleCopyText} onCiteCurrent={handleCiteCurrent} onClose={onClose}
            />

            <div className={`min-h-0 flex-1 overflow-auto ${showSandbox ? 'flex justify-center bg-[var(--fill-2)]/70 p-2.5 sm:p-4' : 'p-4 sm:p-5'}`}>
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
                {showSandbox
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
