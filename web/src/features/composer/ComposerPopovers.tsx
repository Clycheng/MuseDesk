import type { Dispatch, SetStateAction } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Users, X } from 'lucide-react';
import { APPLE_SPRING, getEngineInfo } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import { MENTION_ALL_TOKEN } from '@/features/chat/mentionComposer';
import type { Agent, ArchivedSession, Host, Thread } from '@/types/musedesk';

export function ComposerPopovers({
  activeHost,
  activeThread,
  isSimple,
  mentionOpen,
  mentionQuery,
  mentionIndex,
  setMentionIndex,
  mentionCandidates,
  showMentionAll = false,
  groupMemberCount = 0,
  insertMention,
  citeOpen,
  setCiteOpen,
  citeQuery,
  setCiteQuery,
  archiveSessions,
  citedSessions,
  setCitedSessions,
  workflowPromptMode,
  agentById,
  onClearWorkflowPromptMode,
}: {
  activeHost: Host;
  activeThread: Thread;
  isSimple: boolean;
  mentionOpen: boolean;
  mentionQuery: string;
  mentionIndex: number;
  setMentionIndex: (idx: number) => void;
  mentionCandidates: Agent[];
  showMentionAll?: boolean;
  groupMemberCount?: number;
  insertMention: (name: string) => void;
  citeOpen: boolean;
  setCiteOpen: (v: boolean) => void;
  citeQuery: string;
  setCiteQuery: (q: string) => void;
  archiveSessions: ArchivedSession[];
  citedSessions: ArchivedSession[];
  setCitedSessions: Dispatch<SetStateAction<ArchivedSession[]>>;
  workflowPromptMode: 'revise' | 'supplement' | undefined;
  agentById: (id?: string) => Agent | undefined;
  onClearWorkflowPromptMode: () => void;
}) {
  const { pick } = useT();
  const mentionOffset = showMentionAll ? 1 : 0;
  const totalMentionCount = mentionOffset + mentionCandidates.length;
  const clampedMentionIdx = totalMentionCount > 0 ? Math.min(mentionIndex, totalMentionCount - 1) : 0;

  return (
    <>
      <AnimatePresence>
        {mentionOpen && activeThread.type === 'group' && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.96 }}
            transition={APPLE_SPRING}
            className="absolute bottom-full left-0 z-30 mb-2 w-[min(320px,100%)] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--elevated)] shadow-[0_20px_50px_-14px_rgba(0,0,0,0.28)] backdrop-blur-2xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--sep)]/70 px-3 py-2">
              <span className="text-[11.5px] font-semibold text-[var(--ink-2)]">
                {mentionQuery ? pick(`匹配 “@${mentionQuery}”`, `Matching "@${mentionQuery}"`) : pick('选择要 @ 的成员', 'Mention a member')}
              </span>
              <span className="text-[10.5px] text-[var(--ink-3)]">{pick('↑↓ 选择 · Enter 确认', '↑↓ navigate · Enter select')}</span>
            </div>
            <div className="max-h-60 divide-y divide-[var(--sep)]/40 overflow-y-auto p-1.5">
              {totalMentionCount === 0 ? (
                <div className="py-4 text-center text-xs text-[var(--ink-3)]">没有匹配的群成员</div>
              ) : (
                <>
                  {showMentionAll && (
                    <button
                      type="button"
                      data-testid="mention-option-all"
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setMentionIndex(0)}
                      onClick={() => insertMention(MENTION_ALL_TOKEN)}
                      className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                        clampedMentionIdx === 0
                          ? 'bg-amber-500/14 dark:bg-amber-500/18'
                          : 'hover:bg-[var(--fill-2)]'
                      }`}
                    >
                      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500/18 text-amber-700 dark:bg-amber-500/22 dark:text-amber-300">
                        <Users size={15} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13.5px] font-semibold text-amber-700 dark:text-amber-300">
                            @{MENTION_ALL_TOKEN}
                          </span>
                          <span className="shrink-0 rounded-full bg-amber-500/16 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                            {pick('群发', 'All')}
                          </span>
                        </div>
                        <div className="truncate text-[11.5px] text-[var(--ink-2)]">
                          {pick(`通知全部 ${groupMemberCount} 位成员`, `Notify all ${groupMemberCount} members`)}
                        </div>
                      </div>
                    </button>
                  )}
                  {mentionCandidates.map((a, idx) => {
                    const itemIdx = idx + mentionOffset;
                    const highlighted = itemIdx === clampedMentionIdx;
                    const isLead = activeThread.lead === a.id;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setMentionIndex(itemIdx)}
                        onClick={() => insertMention(a.name)}
                        className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                          highlighted ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--fill-2)]'
                        }`}
                      >
                        <AgentAvatar name={a.name} grad={a.grad} size={32} status={a.status} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className={`truncate text-[13.5px] font-semibold ${highlighted ? 'text-[var(--accent)]' : 'text-[var(--ink)]'}`}>
                              {a.name}
                            </span>
                            {isSimple && <AIBadge />}
                            {isLead && (
                              <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">
                                组长
                              </span>
                            )}
                          </div>
                          <div className="truncate text-[11.5px] text-[var(--ink-2)]">
                            {a.profile?.summary ? `${a.role} · ${a.profile.summary}` : a.role}
                          </div>
                        </div>
                        {!isSimple && <EnginePill engine={a.engine} info={getEngineInfo(activeHost, a.engine)} />}
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </motion.div>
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
                    onClick={() => {
                      setCitedSessions((prev) => (picked ? prev.filter((x) => x.id !== s.id) : [...prev, s].slice(0, 3)));
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                      picked ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'hover:bg-[var(--fill-2)]'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate font-medium">{s.title}</span>
                    <span className="shrink-0 rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]">
                      {s.sourceEngine === 'claude' ? 'Claude' : s.sourceEngine === 'codex' ? 'Codex' : 'Antigravity'}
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
            {workflowPromptMode === 'revise'
              ? (() => {
                  const curStep = activeThread.workflow.steps[activeThread.workflow.currentStepIndex];
                  const ownerName = curStep ? agentById(curStep.agentId)?.name || pick('成员', 'Member') : '';
                  return pick(
                    `正在给 ${ownerName} 提修改意见，发送后重做「${curStep?.title || ''}」`,
                    `Sending revision notes to ${ownerName} to redo "${curStep?.title || ''}"`,
                  );
                })()
              : (() => {
                  const curIdx = activeThread.workflow.currentStepIndex;
                  const curStep = activeThread.workflow.steps[curIdx];
                  const targetIdx =
                    curStep?.rejectTargetStepIndex !== undefined ? curStep.rejectTargetStepIndex : Math.max(0, curIdx - 1);
                  const targetStep = activeThread.workflow.steps[targetIdx];
                  const reworkName = targetStep ? agentById(targetStep.agentId)?.name || pick('成员', 'Member') : '';
                  return pick(
                    `发送补充要求后，将由 ${reworkName} 重新修改（打回次数清零）`,
                    `Your instructions will be sent to ${reworkName} to revise (review counter resets)`,
                  );
                })()}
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
