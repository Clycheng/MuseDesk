import {
  AlertCircle, Check, Code2, Copy, Download, Eye, FileText, Maximize2, MessageSquarePlus,
  Minimize2, Monitor, Smartphone, Table2, X,
} from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { LocalFileViewerState } from '@/stores/useWorkspaceStore';
import { formatBytes, formatDateTime } from './localFsHelpers';

export interface LocalFilePreviewHeaderProps {
  viewer: LocalFileViewerState; isSimple: boolean; headerBoxClass: string; HeaderIcon: typeof FileText;
  canRender: boolean; showRendered: boolean; isHTML: boolean; delimitedKind: 'csv' | 'tsv' | null;
  canExpand: boolean; viewMode: 'preview' | 'source'; viewport: 'desktop' | 'mobile'; expanded: boolean;
  copied?: boolean; copyStatus?: 'idle' | 'copied' | 'failed'; canCite: boolean; showCiteButton: boolean;
  onChangeViewMode: (mode: 'preview' | 'source') => void; onChangeViewport: (vp: 'desktop' | 'mobile') => void;
  onToggleExpanded: () => void; onCopyText: () => void; onCiteCurrent: () => void; onClose: () => void;
}

export function LocalFilePreviewHeader({
  viewer, isSimple, headerBoxClass, HeaderIcon, canRender, showRendered, isHTML, delimitedKind,
  canExpand, viewMode, viewport, expanded, copied = false, copyStatus, canCite, showCiteButton,
  onChangeViewMode, onChangeViewport, onToggleExpanded, onCopyText, onCiteCurrent, onClose,
}: LocalFilePreviewHeaderProps) {
  const { pick } = useT();
  const resolvedCopyStatus = copyStatus ?? (copied ? 'copied' : 'idle');

  return (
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
        <button type="button" onClick={onClose} aria-label={pick('关闭', 'Close')} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] hover:bg-[var(--fill-strong)] sm:hidden">
          <X size={15} />
        </button>
      </div>

      <div className="flex max-w-full flex-wrap items-center gap-1.5">
        {canRender && (
          <div className="inline-flex items-center rounded-full bg-[var(--fill)] p-0.5 ring-1 ring-black/5 dark:ring-white/8">
            <button type="button" data-testid="preview-mode-rendered" onClick={() => onChangeViewMode('preview')} className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition ${viewMode === 'preview' ? 'bg-[var(--surface-solid)] text-[var(--accent)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
              {delimitedKind ? <Table2 size={12} /> : <Eye size={12} />}
              <span>{delimitedKind ? pick('表格预览', 'Table') : pick('渲染预览', 'Preview')}</span>
            </button>
            <button type="button" data-testid="preview-mode-source" onClick={() => onChangeViewMode('source')} className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-semibold transition ${viewMode === 'source' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
              <Code2 size={12} />
              <span>{pick('源码', 'Source')}</span>
            </button>
          </div>
        )}

        {showRendered && isHTML && (
          <div className="hidden items-center rounded-full bg-[var(--fill)] p-0.5 ring-1 ring-black/5 sm:inline-flex dark:ring-white/8">
            <button type="button" onClick={() => onChangeViewport('desktop')} title={pick('桌面宽度', 'Desktop width')} className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${viewport === 'desktop' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'}`}>
              <Monitor size={13} />
            </button>
            <button type="button" onClick={() => onChangeViewport('mobile')} title={pick('手机宽度 (390px)', 'Mobile width (390px)')} className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition ${viewport === 'mobile' ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-xs' : 'text-[var(--ink-3)] hover:text-[var(--ink)]'}`}>
              <Smartphone size={13} />
            </button>
          </div>
        )}

        {canExpand && (
          <button
            type="button" onClick={onToggleExpanded}
            title={expanded ? pick('还原窗口', 'Restore size') : pick('展开全屏', 'Expand view')}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
          >
            {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
        )}

        {viewer.isText && viewer.textContent && (
          <button
            type="button" data-testid="preview-modal-copy-btn" onClick={onCopyText}
            className={`inline-flex h-8 items-center gap-1 rounded-full px-3 text-xs font-semibold transition ${
              resolvedCopyStatus === 'failed'
                ? 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300'
                : 'bg-[var(--fill)] hover:bg-[var(--fill-strong)]'
            }`}
          >
            {resolvedCopyStatus === 'copied' ? <Check size={12} className="text-emerald-500" />
              : resolvedCopyStatus === 'failed' ? <AlertCircle size={12} className="text-amber-600 dark:text-amber-300" />
              : <Copy size={12} />}
            <span className={resolvedCopyStatus === 'idle' ? 'hidden sm:inline' : ''}>
              {resolvedCopyStatus === 'copied' ? pick('已复制', 'Copied')
                : resolvedCopyStatus === 'failed' ? pick('复制失败', 'Copy failed')
                : pick('复制', 'Copy')}
            </span>
          </button>
        )}

        {showCiteButton && (
          <button
            type="button" data-testid="preview-modal-cite-btn" disabled={!canCite}
            title={canCite ? pick('引用到对话', 'Cite in chat') : pick('请先选择一个对话', 'Select a conversation first')}
            onClick={onCiteCurrent}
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
  );
}
