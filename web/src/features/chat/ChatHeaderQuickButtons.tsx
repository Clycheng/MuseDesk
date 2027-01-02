import { BookOpen, FileDiff, FolderOpen, Search } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { getCounterButtonWidthClass } from './chatHeaderActionsModel';

export interface ChatHeaderQuickButtonsProps {
  showSearchButton?: boolean;
  searchOpen?: boolean;
  showFilesButton: boolean;
  showDocsButton: boolean;
  showDiffButton: boolean;
  visibleDocsCount: number;
  diffChangesCount: number;
  onToggleSearch?: () => void;
  onOpenFiles: () => void;
  onOpenDocs: () => void;
  onOpenDiff: () => void;
}

export function ChatHeaderQuickButtons({
  showSearchButton = false,
  searchOpen = false,
  showFilesButton,
  showDocsButton,
  showDiffButton,
  visibleDocsCount,
  diffChangesCount,
  onToggleSearch,
  onOpenFiles,
  onOpenDocs,
  onOpenDiff,
}: ChatHeaderQuickButtonsProps) {
  const { t, pick } = useT();

  return (
    <>
      {showSearchButton && onToggleSearch && (
        <button
          type="button" data-testid="topbar-chat-search-btn" onClick={onToggleSearch} aria-pressed={searchOpen}
          title={pick('搜索消息 (⌘/Ctrl+F)', 'Search messages (⌘/Ctrl+F)')} aria-label={pick('搜索消息', 'Search messages')}
          className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition ${
            searchOpen ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--fill)] text-[var(--ink)] hover:bg-[var(--fill-strong)]'
          }`}
        >
          <Search size={14} className="shrink-0" aria-hidden="true" />
        </button>
      )}

      {showFilesButton && (
        <button
          type="button"
          data-testid="topbar-workspace-files-btn"
          onClick={onOpenFiles}
          title={pick(
            '工作区文件：浏览、上传并引用电脑上的文件（云端不落盘）',
            'Workspace Files: browse, upload, and cite local files (zero cloud storage)',
          )}
          aria-label={pick('工作区文件', 'Workspace Files')}
          className="hidden h-8 w-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] px-0 text-xs font-semibold whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:inline-flex xl:w-auto xl:px-2.5"
        >
          <FolderOpen size={14} className="shrink-0 text-sky-500" />
          <span className="hidden xl:inline">{pick('文件', 'Files')}</span>
        </button>
      )}

      {showDocsButton && (
        <button
          type="button"
          onClick={onOpenDocs}
          title={t('wb.docs')}
          aria-label={t('wb.docs')}
          className={`hidden h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] text-xs font-semibold whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:inline-flex ${getCounterButtonWidthClass(visibleDocsCount)}`}
        >
          <BookOpen size={14} className="shrink-0 text-[var(--accent)]" />
          <span className="hidden xl:inline">{t('wb.docs')}</span>
          {visibleDocsCount > 0 && (
            <span className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent-soft)] px-1 text-[10.5px] font-semibold text-[var(--accent)]">
              {visibleDocsCount}
            </span>
          )}
        </button>
      )}

      {showDiffButton && (
        <button
          type="button"
          data-testid="topbar-diff-btn"
          onClick={onOpenDiff}
          title={pick('查看代码改动', 'View code changes')}
          aria-label={pick('改动', 'Changes')}
          className={`hidden h-8 shrink-0 items-center justify-center gap-1.5 rounded-full bg-[var(--fill)] text-xs font-semibold whitespace-nowrap transition hover:bg-[var(--fill-strong)] lg:inline-flex ${getCounterButtonWidthClass(diffChangesCount)}`}
        >
          <FileDiff size={14} className="shrink-0 text-[#34c759]" />
          <span className="hidden xl:inline">{pick('改动', 'Diff')}</span>
          {diffChangesCount > 0 && (
            <span className="inline-flex h-4.5 min-w-4.5 shrink-0 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10.5px] font-semibold text-white">
              {diffChangesCount}
            </span>
          )}
        </button>
      )}
    </>
  );
}
