import { ArrowLeft, ChevronRight, Eye, EyeOff, Folder, FolderOpen, HardDrive, Home, RefreshCw, Search, Upload, X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { MAX_UPLOAD_FILE_BYTES, type SimpleBreadcrumbsResult } from '@/lib/workspaceFiles';
import type { LocalFSShortcut } from '@/stores/useWorkspaceStore';
import { getShortcutLabel } from './localFsHelpers';

export const CHUNKED_UPLOAD_THRESHOLD_BYTES = 4 * 1024 * 1024;

export type LocalUploadFileValidation =
  | { ok: true; chunked: boolean }
  | { ok: false; error: string };

export function validateLocalUploadFile(
  file: { name?: string; size?: number } | null | undefined,
  pick: (zh: string, en: string) => string,
): LocalUploadFileValidation {
  if (!file || !file.size || file.size <= 0) {
    return { ok: false, error: pick(`「${file?.name || '文件'}」是空文件（0 B），已跳过`, `"${file?.name || 'File'}" is empty (0 B) and was skipped`) };
  }
  if (file.size > MAX_UPLOAD_FILE_BYTES) {
    return { ok: false, error: pick(`「${file.name}」超过 25 MiB 上限，无法直传`, `"${file.name}" exceeds the 25 MiB limit`) };
  }
  return { ok: true, chunked: file.size > CHUNKED_UPLOAD_THRESHOLD_BYTES };
}

export interface LocalMediaDrawerToolbarProps {
  hostName: string; hostOnline: boolean; isSimple: boolean; isGitRepo?: boolean;
  path: string; parentPath: string; workspacePath?: string; loading: boolean;
  hasUploadHandler: boolean; canUploadHere: boolean; visibleShortcuts: LocalFSShortcut[];
  simpleBreadcrumbs: SimpleBreadcrumbsResult; pathInput: string; onPathInputChange: (val: string) => void;
  query: string; onQueryChange: (val: string) => void;
  filterMode: 'all' | 'docs' | 'images'; onFilterModeChange: (mode: 'all' | 'docs' | 'images') => void;
  showHidden: boolean; effectiveShowHidden: boolean; onToggleHidden: () => void;
  onNavigate: (dirPath?: string, showHidden?: boolean) => void; onTriggerUpload: () => void; onClose: () => void;
}

export function LocalMediaDrawerToolbar({
  hostName, hostOnline, isSimple, isGitRepo, path, parentPath, workspacePath, loading,
  hasUploadHandler, canUploadHere, visibleShortcuts, simpleBreadcrumbs, pathInput,
  onPathInputChange, query, onQueryChange, filterMode, onFilterModeChange, showHidden,
  effectiveShowHidden, onToggleHidden, onNavigate, onTriggerUpload, onClose,
}: LocalMediaDrawerToolbarProps) {
  const { pick } = useT();

  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-[var(--sep)] px-3.5 py-3.5 sm:px-5 sm:py-4">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-indigo-500 text-white shadow-xs">
            <FolderOpen size={16} />
          </span>
          <div className="min-w-0">
            <h2 className="truncate text-[16px] font-bold tracking-tight">{pick('工作区文件', 'Workspace Files')}</h2>
            <div className="flex items-center gap-1.5 text-[11px] text-[var(--ink-2)]">
              <HardDrive size={11} className="shrink-0 text-emerald-500" />
              <span className="truncate">{hostName}</span>
              <span>·</span>
              <span className="truncate font-medium text-emerald-700 dark:text-emerald-400">
                {pick('端到端直传 · 云端不落盘', 'Direct stream · Zero cloud storage')}
              </span>
            </div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {hasUploadHandler && (
            <button
              type="button" data-testid="workspace-files-upload-btn" disabled={!canUploadHere} onClick={onTriggerUpload}
              title={!hostOnline ? pick('主机离线，暂时无法上传', 'Host is offline') : pick('上传文件到当前目录（最大 25 MiB）', 'Upload files to this folder (up to 25 MiB)')}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--accent)] px-3 text-xs font-semibold text-white shadow-xs transition hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-1 disabled:opacity-40"
            >
              <Upload size={13} />
              <span>{pick('上传文件', 'Upload')}</span>
            </button>
          )}
          <button
            type="button" onClick={onClose} aria-label={pick('关闭', 'Close')}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div className="space-y-2.5 border-b border-[var(--sep)] bg-[var(--fill-2)]/45 px-3.5 py-3 sm:px-5">
        {visibleShortcuts.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {visibleShortcuts.map((s) => (
              <button
                key={s.path} type="button" data-shortcut-kind={s.kind} onClick={() => onNavigate(s.path, effectiveShowHidden)}
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
                  path === s.path ? 'bg-[var(--accent)] text-white shadow-xs' : 'bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/5 hover:text-[var(--ink)] dark:ring-white/10'
                }`}
              >
                {s.kind === 'home' ? <Home size={11} /> : <Folder size={11} />}
                <span>{getShortcutLabel(s, isSimple, isGitRepo, pick)}</span>
              </button>
            ))}
          </div>
        )}

        {isSimple ? (
          <div className="flex items-center gap-1.5" data-testid="simple-breadcrumbs-bar">
            <button type="button" disabled={!simpleBreadcrumbs.canGoUp || !parentPath || loading} onClick={() => parentPath && onNavigate(parentPath, false)} title={pick('返回上级目录', 'Up one level')} aria-label={pick('返回上级目录', 'Up one level')} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-35 dark:ring-white/10">
              <ArrowLeft size={15} />
            </button>
            <nav aria-label={pick('当前目录位置', 'Current folder location')} className="flex h-9 min-w-0 flex-1 items-center gap-1 overflow-x-auto rounded-xl bg-[var(--surface-solid)] px-3 text-xs ring-1 ring-black/6 dark:ring-white/10">
              {simpleBreadcrumbs.items.length === 0 ? (
                <span className="truncate text-[var(--ink-3)]">{pick('正在读取…', 'Loading…')}</span>
              ) : (
                simpleBreadcrumbs.items.map((item, idx) => {
                  const isLast = idx === simpleBreadcrumbs.items.length - 1;
                  return (
                    <div key={`${item.label}-${idx}`} className="flex shrink-0 items-center gap-1">
                      {idx > 0 && <ChevronRight size={12} className="shrink-0 text-[var(--ink-3)]" />}
                      {item.collapsed ? <span className="px-0.5 text-[var(--ink-3)]">…</span>
                        : isLast || !item.path ? <span className="max-w-[160px] truncate font-semibold text-[var(--ink)]">{item.label}</span>
                          : <button type="button" onClick={() => onNavigate(item.path, false)} className="max-w-[120px] truncate font-medium text-[var(--ink-2)] transition hover:text-[var(--accent)]">{item.label}</button>}
                    </div>
                  );
                })
              )}
            </nav>
            <button type="button" onClick={() => onNavigate(path || workspacePath, false)} title={pick('刷新目录', 'Refresh')} aria-label={pick('刷新目录', 'Refresh')} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/6 transition hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:ring-white/10">
              <RefreshCw size={14} className={loading ? 'animate-spin text-[var(--accent)]' : ''} />
            </button>
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); onNavigate(pathInput.trim() || workspacePath, showHidden); }} className="flex items-center gap-1.5">
            <button type="button" disabled={!parentPath || loading} onClick={() => parentPath && onNavigate(parentPath, showHidden)} title={pick('返回上级目录', 'Up one level')} aria-label={pick('返回上级目录', 'Up one level')} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink)] ring-1 ring-black/6 transition hover:bg-[var(--fill)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-35 dark:ring-white/10">
              <ArrowLeft size={15} />
            </button>
            <input type="text" data-testid="geek-path-input" value={pathInput} onChange={(e) => onPathInputChange(e.target.value)} placeholder={pick('输入电脑任意目录路径，回车跳转…', 'Paste any Mac/Linux folder path and press Enter…')} className="h-9 min-w-0 flex-1 rounded-xl bg-[var(--surface-solid)] px-3 font-mono text-xs outline-none ring-1 ring-black/6 focus:ring-2 focus:ring-[var(--accent)] dark:ring-white/10" />
            <button type="button" onClick={() => onNavigate(path || workspacePath, showHidden)} title={pick('刷新目录', 'Refresh')} aria-label={pick('刷新目录', 'Refresh')} className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/6 transition hover:text-[var(--ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] dark:ring-white/10">
              <RefreshCw size={14} className={loading ? 'animate-spin text-[var(--accent)]' : ''} />
            </button>
          </form>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative min-w-0 flex-1">
            <Search size={13} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--ink-3)]" />
            <input type="text" value={query} onChange={(e) => onQueryChange(e.target.value)} placeholder={pick('按文件名筛选当前目录…', 'Filter files in this folder…')} className="h-8 w-full rounded-xl bg-[var(--surface-solid)] pr-7 pl-8 text-xs outline-none ring-1 ring-black/5 focus:ring-2 focus:ring-[var(--accent)]/40 dark:ring-white/8" />
            {query && (
              <button type="button" onClick={() => onQueryChange('')} aria-label={pick('清空筛选', 'Clear filter')} className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full p-0.5 text-[var(--ink-3)] hover:text-[var(--ink)]">
                <X size={12} />
              </button>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 sm:justify-end">
            <div role="tablist" aria-label={pick('文件类型筛选', 'Filter by file type')} data-testid="files-filter-bar" className="inline-flex items-center rounded-xl bg-[var(--fill)] p-0.5">
              {([{ id: 'all', label: pick('全部', 'All') }, { id: 'docs', label: pick('文档与表格', 'Docs & Sheets') }, { id: 'images', label: pick('图片', 'Images') }] as const).map((tab) => (
                <button key={tab.id} type="button" role="tab" aria-selected={filterMode === tab.id} data-filter-mode={tab.id} onClick={() => onFilterModeChange(tab.id)} className={`h-7 rounded-lg px-2.5 text-[11px] whitespace-nowrap transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${filterMode === tab.id ? 'bg-[var(--surface-solid)] font-semibold text-[var(--ink)] shadow-xs' : 'font-medium text-[var(--ink-2)] hover:text-[var(--ink)]'}`}>
                  {tab.label}
                </button>
              ))}
            </div>
            {!isSimple && (
              <button type="button" data-testid="geek-hidden-toggle" onClick={onToggleHidden} className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-xl px-2.5 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${showHidden ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--surface-solid)] text-[var(--ink-2)] ring-1 ring-black/5 dark:ring-white/8'}`}>
                {showHidden ? <Eye size={12} /> : <EyeOff size={12} />}
                <span>{pick('隐藏目录', 'Hidden')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
