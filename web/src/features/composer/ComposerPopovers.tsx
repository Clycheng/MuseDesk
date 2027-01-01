import type { Dispatch, SetStateAction } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import type { Agent, ArchivedSession, Host, Thread } from '@/types/musedesk';
import { ComposerMentionPopover } from './ComposerMentionPopover';
import {
  formatArchiveEngineLabel,
  resolveWorkflowPromptBannerText,
  toggleCitedSession,
} from './composerPopoversLogic';

export function ComposerPopovers({
  activeHost, activeThread, isSimple, mentionOpen, mentionQuery, mentionIndex, setMentionIndex,
  mentionCandidates, showMentionAll = false, groupMemberCount = 0, insertMention,
  citeOpen, setCiteOpen, citeQuery, setCiteQuery, archiveSessions, citedSessions, setCitedSessions,
  workflowPromptMode, agentById, onClearWorkflowPromptMode,
}: {
  activeHost: Host; activeThread: Thread; isSimple: boolean;
  mentionOpen: boolean; mentionQuery: string; mentionIndex: number; setMentionIndex: (idx: number) => void;
  mentionCandidates: Agent[]; showMentionAll?: boolean; groupMemberCount?: number; insertMention: (name: string) => void;
  citeOpen: boolean; setCiteOpen: (v: boolean) => void; citeQuery: string; setCiteQuery: (q: string) => void;
  archiveSessions: ArchivedSession[]; citedSessions: ArchivedSession[]; setCitedSessions: Dispatch<SetStateAction<ArchivedSession[]>>;
  workflowPromptMode: 'revise' | 'supplement' | undefined; agentById: (id?: string) => Agent | undefined;
  onClearWorkflowPromptMode: () => void;
}) {
  const { pick } = useT();

  return (
    <>
      <AnimatePresence>
        {mentionOpen && activeThread.type === 'group' && (
          <ComposerMentionPopover
            activeHost={activeHost}
            activeThread={activeThread}
            isSimple={isSimple}
            mentionQuery={mentionQuery}
            mentionIndex={mentionIndex}
            setMentionIndex={setMentionIndex}
            mentionCandidates={mentionCandidates}
            showMentionAll={showMentionAll}
            groupMemberCount={groupMemberCount}
            insertMention={insertMention}
            pick={pick}
          />
        )}

        {citeOpen && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            className="absolute right-0 bottom-full left-0 mb-2 rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)] p-3 shadow-2xl"
          >
            <div className="mb-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--ink-2)]">
                手动引用跨端历史会话（不选也会由引擎通过本地 MCP 自动按需检索）
              </span>
              <button
                type="button"
                onClick={() => setCiteOpen(false)}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--ink-2)]"
              >
                <X size={12} />
              </button>
            </div>
            <input
              value={citeQuery}
              onChange={(e) => setCiteQuery(e.target.value)}
              placeholder="按关键词筛选 CC / Codex / Antigravity 历史会话…"
              className="mb-2 h-8.5 w-full rounded-xl bg-[var(--fill-2)] px-3 text-xs outline-none focus:ring-2 focus:ring-[var(--accent)]/40"
            />
            <div className="max-h-44 space-y-1 overflow-y-auto">
              {archiveSessions.slice(0, 12).map((s) => {
                const picked = citedSessions.some((x) => x.id === s.id);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setCitedSessions((prev) => toggleCitedSession(prev, s))}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                      picked ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'hover:bg-[var(--fill-2)]'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">{s.title}</span>
                    <span className="shrink-0 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]">
                      {formatArchiveEngineLabel(s.sourceEngine)}
                    </span>
                  </button>
                );
              })}
              {archiveSessions.length === 0 && (
                <div className="py-3 text-center text-xs text-[var(--ink-3)]">暂无匹配的历史会话</div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {activeThread.type === 'group' && activeThread.workflow && workflowPromptMode && (
        <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl border border-amber-500/35 bg-[#fffbeb] px-3.5 py-2 text-xs text-[#92400e] dark:border-amber-500/25 dark:bg-[#2a2112] dark:text-[#fcd34d]">
          <span className="min-w-0 flex-1 font-medium">
            {resolveWorkflowPromptBannerText(activeThread.workflow, workflowPromptMode, agentById, pick)}
          </span>
          <button
            type="button"
            onClick={onClearWorkflowPromptMode}
            className="shrink-0 cursor-pointer rounded-full bg-black/8 px-2.5 py-0.5 text-[11px] font-semibold hover:bg-black/14 dark:bg-white/12"
          >
            {pick('取消', 'Cancel')}
          </button>
        </div>
      )}
    </>
  );
}
