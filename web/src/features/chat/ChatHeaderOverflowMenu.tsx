import { AnimatePresence, motion } from 'framer-motion';
import { Activity, BookOpen, Eye, FileDiff, FolderOpen, Globe, MoreHorizontal, Settings } from 'lucide-react';
import { APPLE_SPRING } from '@/lib/constants';
import { LOCALES, useT, type Locale } from '@/lib/i18n';
import type { UIMode } from '@/lib/uiMode';
import { UIModeSwitcher } from '@/components/UIModeSwitcher';
import { ChatExportMenuItems } from '@/features/chat/ChatExportMenuItems';
import type { Agent, Thread, ThreadMemoryState } from '@/types/musedesk';

export function ChatHeaderOverflowMenu({
  activeThread,
  agents = [],
  isSimple,
  isSharedMember = false,
  isNonOwner = false,
  uiMode,
  visibleDocsCount,
  showGitDiffEntry,
  activeMemory,
  memPct,
  memBadgeClass,
  mobileMoreOpen,
  setMobileMoreOpen,
  onOpenSettingsOrHost,
  onOpenFiles,
  onOpenDocs,
  onOpenMemory,
  onOpenDiff,
  onChangeUIMode,
}: {
  activeThread: Thread | null;
  agents?: Agent[];
  isSimple: boolean;
  isSharedMember?: boolean;
  isNonOwner?: boolean;
  uiMode: UIMode;
  visibleDocsCount: number;
  showGitDiffEntry: boolean;
  activeMemory: ThreadMemoryState | undefined;
  memPct: number;
  memBadgeClass: string;
  mobileMoreOpen: boolean;
  setMobileMoreOpen: (fn: boolean | ((v: boolean) => boolean)) => void;
  onOpenSettingsOrHost: () => void;
  onOpenFiles: () => void;
  onOpenDocs: () => void;
  onOpenMemory: () => void;
  onOpenDiff: () => void;
  onChangeUIMode: (mode: UIMode) => void;
}) {
  const { t, pick, locale, setLocale } = useT();

  return (
    <div className="relative shrink-0" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        data-testid="chat-header-overflow-btn"
        onClick={() => setMobileMoreOpen((v) => !v)}
        aria-label={pick('更多操作', 'More actions')}
        title={pick('更多操作与语言设置', 'More actions & language')}
        aria-expanded={mobileMoreOpen}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] whitespace-nowrap transition hover:bg-[var(--fill-strong)]"
      >
        <MoreHorizontal size={16} />
      </button>

      <AnimatePresence>
        {mobileMoreOpen && (
          <motion.div
            data-testid="chat-header-overflow-menu"
            initial={{ opacity: 0, y: -4, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={APPLE_SPRING}
            className="absolute top-[calc(100%+6px)] right-0 z-50 w-52 overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--elevated)] p-1.5 shadow-[0_20px_50px_-14px_rgba(0,0,0,0.28)] backdrop-blur-2xl"
          >
            {!isSharedMember && (
              <button
                type="button"
                data-testid="mobile-more-files-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  onOpenFiles();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)] lg:hidden"
              >
                <FolderOpen size={14} className="shrink-0 text-sky-500" />
                <span>{pick('工作区文件', 'Workspace Files')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setMobileMoreOpen(false);
                onOpenDocs();
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)] lg:hidden"
            >
              <BookOpen size={14} className="shrink-0 text-[var(--accent)]" />
              <span className="flex-1">{t('wb.docs')}</span>
              {visibleDocsCount > 0 && (
                <span className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--accent)]">
                  {visibleDocsCount}
                </span>
              )}
            </button>

            {!isSimple && !isSharedMember && activeThread && (
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  onOpenMemory();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)] sm:hidden"
              >
                <Activity size={14} className="shrink-0 text-[var(--accent)]" />
                <span className="flex-1">{pick('上下文与记忆', 'Context & Memory')}</span>
                <span className={`rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${memBadgeClass}`}>
                  {activeMemory?.health?.estimated ? '~' : ''}
                  {memPct}%
                </span>
              </button>
            )}

            {showGitDiffEntry && !isNonOwner && activeThread && (
              <button
                type="button"
                data-testid="mobile-more-diff-btn"
                onClick={() => {
                  setMobileMoreOpen(false);
                  onOpenDiff();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)] lg:hidden"
              >
                <FileDiff size={14} className="shrink-0 text-[#34c759]" />
                <span className="flex-1">{pick('代码改动', 'Changes')}</span>
                {activeThread.changes > 0 && (
                  <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10.5px] font-semibold text-white">
                    {activeThread.changes}
                  </span>
                )}
              </button>
            )}

            {!isSharedMember && (
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  onOpenSettingsOrHost();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--fill-2)]"
              >
                <Settings size={14} className="shrink-0 text-[var(--ink-2)]" />
                <span>{pick('详情和设置', 'Details & Settings')}</span>
              </button>
            )}

            {activeThread && (
              <ChatExportMenuItems thread={activeThread} agents={agents} onAfterAction={() => setMobileMoreOpen(false)} />
            )}

            <div className="my-1 h-px bg-[var(--sep)]" />

            <div className="px-2.5 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
              <span className="inline-flex items-center gap-1">
                <Eye size={11} /> {pick('工作台视角', 'View Mode')}
              </span>
            </div>
            <div className="px-1 pb-1">
              <UIModeSwitcher
                size="sm"
                compactLabels
                fullWidth
                value={uiMode}
                onChange={(m) => {
                  onChangeUIMode(m);
                  setMobileMoreOpen(false);
                }}
              />
            </div>

            <div className="my-1 h-px bg-[var(--sep)]" />

            <div className="px-2.5 py-1 text-[10.5px] font-semibold text-[var(--ink-3)]">
              <span className="inline-flex items-center gap-1">
                <Globe size={11} /> {pick('语言', 'Language')}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1 px-1 pb-1">
              {LOCALES.map((item) => {
                const active = item.code === locale;
                return (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => {
                      setLocale(item.code as Locale);
                      setMobileMoreOpen(false);
                    }}
                    className={`rounded-lg px-2 py-1 text-center text-[11px] font-medium transition ${
                      active ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]' : 'text-[var(--ink)] hover:bg-[var(--fill-2)]'
                    }`}
                  >
                    {item.short}
                  </button>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
