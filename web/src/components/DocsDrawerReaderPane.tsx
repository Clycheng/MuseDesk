import { Check, Code2, Copy, Eye, Loader2, Pin } from 'lucide-react';
import { DocumentPreviewFrame } from '@/components/DocumentPreviewFrame';
import type { DocReaderState } from '@/types/musedesk';

export function sourceLabel(src: string): string {
  const labels: Record<string, string> = {
    antigravity: 'Antigravity',
    claude: 'Claude',
    codex: 'Codex',
    musedesk: 'MuseDesk',
    workspace: '仓库文档',
  };
  return labels[src] ?? src;
}

export interface DocsDrawerReaderPaneParams {
  reader: DocReaderState;
  isNonOwner: boolean;
  rawView: boolean;
  wideMode: boolean;
  copiedPath: boolean;
  readerWorkspaceRoot?: string;
  onRawViewChange: (v: boolean) => void;
  onWideModeChange: (v: boolean) => void;
  onCopyPath: () => void;
  onPin: (docId: string, pinned: boolean) => void;
  onOpenLocalFile?: (localPath: string) => void;
}

export function renderDocsDrawerReaderPane({
  reader,
  isNonOwner,
  rawView,
  wideMode,
  copiedPath,
  readerWorkspaceRoot,
  onRawViewChange,
  onWideModeChange,
  onCopyPath,
  onPin,
  onOpenLocalFile,
}: DocsDrawerReaderPaneParams) {
  if (reader.loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-16 text-xs text-[var(--ink-2)]">
        <Loader2 size={16} className="animate-spin text-[var(--accent)]" />
        正在读取文档…
      </div>
    );
  }
  if (reader.error) {
    return <div className="rounded-2xl bg-red-500/10 p-4 text-xs text-red-500">{reader.error}</div>;
  }
  return (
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
                onClick={() => onRawViewChange(false)}
                className={`inline-flex h-6.5 items-center gap-1 rounded-full px-2 text-[11px] font-semibold transition ${!rawView ? 'bg-[var(--surface-solid)] text-[var(--ink)] shadow-2xs' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'}`}
              >
                <Eye size={11} />
                预览
              </button>
              <button
                type="button"
                onClick={() => onRawViewChange(true)}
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
                onClick={onCopyPath}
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
                reader.doc.pinned ? 'bg-[var(--accent)] text-white' : 'bg-[var(--fill)] text-[var(--ink-2)]'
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
          onWideChange={onWideModeChange}
        />
      )}
    </div>
  );
}
