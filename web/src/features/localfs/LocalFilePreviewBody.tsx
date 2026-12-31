import { Download, FileText, Loader2, MessageSquarePlus, ShieldCheck } from 'lucide-react';
import { DocumentPreviewFrame } from '@/components/DocumentPreviewFrame';
import { useT } from '@/lib/i18n';
import type { FilteredDelimitedRows, OfficeDocInfo, ParsedDelimitedTable } from '@/lib/workspaceFiles';
import type { LocalFileViewerState } from '@/stores/useWorkspaceStore';
import { HTML_PREVIEW_SANDBOX } from './localFsHelpers';
import { LocalDelimitedTablePreview, LocalOfficePreviewCard } from './LocalOfficeAndTablePreview';

export interface LocalFilePreviewBodyProps {
  viewer: LocalFileViewerState;
  showRendered: boolean;
  isHTML: boolean;
  isMarkdown: boolean;
  isPDF: boolean;
  isVideo: boolean;
  isAudio: boolean;
  delimitedKind: 'csv' | 'tsv' | null;
  officeInfo: OfficeDocInfo | null;
  parsedTable: ParsedDelimitedTable | null;
  filteredTable: FilteredDelimitedRows | null;
  tableQuery: string;
  onChangeTableQuery: (val: string) => void;
  viewport: 'desktop' | 'mobile';
  expanded: boolean;
  onExpandedChange: (next: boolean) => void;
  headerBoxClass: string;
  HeaderIcon: typeof FileText;
  isRealLocalPath: boolean;
  canCite: boolean;
  hasCiteHandler: boolean;
  onCiteCurrent: () => void;
  workspaceRoot?: string;
  onOpenLocalFile?: (localPath: string) => void;
}

export function LocalFilePreviewBody({
  viewer, showRendered, isHTML, isMarkdown, isPDF, isVideo, isAudio, delimitedKind,
  officeInfo, parsedTable, filteredTable, tableQuery, onChangeTableQuery, viewport,
  expanded, onExpandedChange, headerBoxClass, HeaderIcon, isRealLocalPath, canCite,
  hasCiteHandler, onCiteCurrent, workspaceRoot, onOpenLocalFile,
}: LocalFilePreviewBodyProps) {
  const { pick } = useT();

  if (viewer.error) {
    return (
      <div className="rounded-2xl bg-red-500/10 px-4 py-4 text-center text-xs font-medium text-red-700 dark:text-red-300">
        {viewer.error}
      </div>
    );
  }

  if (officeInfo) {
    return (
      <LocalOfficePreviewCard
        viewer={viewer} officeInfo={officeInfo} headerBoxClass={headerBoxClass} HeaderIcon={HeaderIcon}
        isRealLocalPath={isRealLocalPath} canCite={canCite} hasCiteHandler={hasCiteHandler} onCiteCurrent={onCiteCurrent}
      />
    );
  }

  if (viewer.loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16 text-center">
        <Loader2 size={26} className="animate-spin text-[var(--accent)]" />
        <div className="text-sm font-semibold">
          {typeof viewer.progress === 'number' && viewer.progress > 0
            ? pick(`正在从本机分片直读文件… ${viewer.progress}%`, `Streaming chunks live from your machine… ${viewer.progress}%`)
            : pick('正在从本机实时加密直读文件…', 'Streaming file live from your machine…')}
        </div>
        {typeof viewer.progress === 'number' && viewer.progress > 0 && (
          <div className="h-1.5 w-56 overflow-hidden rounded-full bg-[var(--fill)]">
            <div className="h-full rounded-full bg-[var(--accent)] transition-all duration-150" style={{ width: `${Math.min(100, viewer.progress)}%` }} />
          </div>
        )}
        <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/12 px-3 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
          <ShieldCheck size={12} />
          {pick('云端 0 存储 · 关闭即释放内存', 'Zero cloud storage · freed on close')}
        </div>
      </div>
    );
  }

  if (isVideo && viewer.dataUrl) {
    return (
      <div className="flex flex-col items-center justify-center gap-3">
        <video src={viewer.dataUrl} controls playsInline className="max-h-[72vh] w-full rounded-2xl bg-black shadow-lg" />
      </div>
    );
  }

  if (isAudio && viewer.dataUrl) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-12">
        <audio src={viewer.dataUrl} controls className="w-full max-w-[480px]" />
      </div>
    );
  }

  if (showRendered && delimitedKind && parsedTable && filteredTable) {
    return (
      <LocalDelimitedTablePreview
        parsedTable={parsedTable} filteredTable={filteredTable}
        tableQuery={tableQuery} onChangeTableQuery={onChangeTableQuery}
      />
    );
  }

  if (showRendered && isHTML) {
    return (
      <iframe
        key={`${viewer.path}-${viewport}`}
        sandbox={HTML_PREVIEW_SANDBOX}
        srcDoc={viewer.textContent}
        title={viewer.name}
        className={`rounded-2xl border border-[var(--sep)] bg-white shadow-lg transition-[width] duration-200 ${
          viewport === 'mobile' ? 'h-full min-h-[68vh] w-[390px] max-w-full' : 'h-full min-h-[72vh] w-full'
        }`}
      />
    );
  }

  if (showRendered && isMarkdown) {
    return (
      <DocumentPreviewFrame
        content={viewer.textContent} currentFilePath={viewer.path} workspaceRoot={workspaceRoot}
        onOpenLocalFile={onOpenLocalFile} wide={expanded} onWideChange={onExpandedChange}
      />
    );
  }

  if (viewer.isText) {
    return (
      <pre data-testid="file-source-pre" className="overflow-x-auto rounded-2xl bg-[#12141c] p-4 font-mono text-[12.5px] leading-relaxed text-zinc-100">
        <code>{viewer.textContent}</code>
      </pre>
    );
  }

  if (isPDF && viewer.dataUrl) {
    return <iframe src={viewer.dataUrl} title={viewer.name} className="h-[72vh] w-full rounded-2xl border border-[var(--sep)] bg-white" />;
  }

  return (
    <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
      <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent)]">
        <FileText size={26} />
      </span>
      <div className="text-sm font-bold">{viewer.name}</div>
      <p className="text-xs text-[var(--ink-2)]">
        {pick('该文件已从你的电脑实时读取完毕，点击下方按钮保存到当前设备。', 'Streamed live from your machine — tap below to save to this device.')}
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {hasCiteHandler && isRealLocalPath && (
          <button type="button" disabled={!canCite} onClick={onCiteCurrent} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-emerald-600 px-5 text-xs font-semibold text-white shadow-sm disabled:opacity-45">
            <MessageSquarePlus size={14} />
            <span>{pick('引用到对话', 'Cite in chat')}</span>
          </button>
        )}
        {viewer.dataUrl && (
          <a href={viewer.dataUrl} download={viewer.name} className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[var(--accent)] px-6 text-xs font-semibold text-white shadow-sm">
            <Download size={14} /> {pick('保存到本地', 'Save File')}
          </a>
        )}
      </div>
    </div>
  );
}
