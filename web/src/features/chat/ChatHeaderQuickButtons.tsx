import { BookOpen, FileDiff, FolderOpen, Search, Star, StickyNote } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { getCounterButtonWidthClass } from './chatHeaderActionsModel';

export interface ChatHeaderQuickButtonsProps {
  showSearchButton?: boolean;
  searchOpen?: boolean;
  starredOpen?: boolean;
  starredCount?: number;
  notesOpen?: boolean;
  hasNote?: boolean;
  showFilesButton: boolean;
  showDocsButton: boolean;
  showDiffButton: boolean;
  visibleDocsCount: number;
  diffChangesCount: number;
  onToggleSearch?: () => void;
  onToggleStarred?: () => void;
  onToggleNotes?: () => void;
  onOpenFiles: () => void;
  onOpenDocs: () => void;
  onOpenDiff: () => void;
}

export function ChatHeaderQuickButtons({
  showSearchButton = false,
  searchOpen = false,
  starredOpen = false,
  starredCount = 0,
  notesOpen = false,
  hasNote = false,
  showFilesButton,
  showDocsButton,
  showDiffButton,
  visibleDocsCount,
  diffChangesCount,
  onToggleSearch,
  onToggleStarred,
  onToggleNotes,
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

      {showSearchButton && onToggleStarred && (
        <button
          type="button" data-testid="topbar-chat-starred-btn" onClick={onToggleStarred} aria-pressed={starredOpen}
          title={pick('查看收藏消息', 'View starred messages')} aria-label={pick('查看收藏消息', 'View starred messages')}
          className={`inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full text-xs font-semibold transition ${
            starredCount > 0 ? 'px-2.5' : 'w-8'
          } ${starredOpen ? 'bg-amber-500/18 text-amber-700 dark:text-amber-300' : 'bg-[var(--fill)] text-[var(--ink)] hover:bg-[var(--fill-strong)]'}`}
        >
          <Star size={14} className={starredCount > 0 || starredOpen ? 'shrink-0 fill-amber-400 text-amber-500' : 'shrink-0'} aria-hidden="true" />
          {starredCount > 0 && (
            <span data-testid="topbar-chat-starred-count" className="font-mono text-[10.5px] font-semibold tabular-nums">{starredCount}</span>
          )}
        </button>
      )}

      {showSearchButton && onToggleNotes && (
        <button
          type="button" data-testid="topbar-chat-notes-btn" onClick={onToggleNotes} aria-pressed={notesOpen}
          title={pick('打开本机便签', 'Open local scratchpad')} aria-label={pick('打开本机便签', 'Open local scratchpad')}
          className={`relative inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold transition ${
            notesOpen ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--fill)] text-[var(--ink)] hover:bg-[var(--fill-strong)]'
          }`}
        >
          <StickyNote size={14} className="shrink-0" aria-hidden="true" />
          {hasNote && (
            <span data-testid="topbar-chat-notes-dot" className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
          )}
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
