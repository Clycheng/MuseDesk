import { motion } from 'framer-motion';
import { Users } from 'lucide-react';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import { MENTION_ALL_TOKEN } from '@/features/chat/mentionComposer';
import { APPLE_SPRING, getEngineInfo } from '@/lib/constants';
import type { Agent, Host, Thread } from '@/types/musedesk';
import { clampMentionIndex } from './composerPopoversLogic';

export interface ComposerMentionPopoverProps {
  activeHost: Host;
  activeThread: Thread;
  isSimple: boolean;
  mentionQuery: string;
  mentionIndex: number;
  setMentionIndex: (idx: number) => void;
  mentionCandidates: Agent[];
  showMentionAll: boolean;
  groupMemberCount: number;
  insertMention: (name: string) => void;
  pick: (zh: string, en: string) => string;
}

export function ComposerMentionPopover({
  activeHost, activeThread, isSimple, mentionQuery, mentionIndex,
  setMentionIndex, mentionCandidates, showMentionAll, groupMemberCount, insertMention, pick,
}: ComposerMentionPopoverProps) {
  const { mentionOffset, totalMentionCount, clampedIndex } = clampMentionIndex(
    mentionIndex,
    mentionCandidates.length,
    showMentionAll,
  );

  return (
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
                  clampedIndex === 0 ? 'bg-amber-500/14 dark:bg-amber-500/18' : 'hover:bg-[var(--fill-2)]'
                }`}
              >
                <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-500/18 text-amber-700 dark:bg-amber-500/22 dark:text-amber-300">
                  <Users size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-[13.5px] font-semibold text-amber-700 dark:text-amber-300">@{MENTION_ALL_TOKEN}</span>
                    <span className="shrink-0 rounded-full bg-amber-500/16 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">{pick('群发', 'All')}</span>
                  </div>
                  <div className="truncate text-[11.5px] text-[var(--ink-2)]">{pick(`通知全部 ${groupMemberCount} 位成员`, `Notify all ${groupMemberCount} members`)}</div>
                </div>
              </button>
            )}
            {mentionCandidates.map((a, idx) => {
              const itemIdx = idx + mentionOffset;
              const highlighted = itemIdx === clampedIndex;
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
                      <span className={`truncate text-[13.5px] font-semibold ${highlighted ? 'text-[var(--accent)]' : 'text-[var(--ink)]'}`}>{a.name}</span>
                      {isSimple && <AIBadge />}
                      {isLead && <span className="shrink-0 rounded-full bg-[var(--fill)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ink-2)]">组长</span>}
                    </div>
                    <div className="truncate text-[11.5px] text-[var(--ink-2)]">{a.profile?.summary ? `${a.role} · ${a.profile.summary}` : a.role}</div>
                  </div>
                  {!isSimple && <EnginePill engine={a.engine} info={getEngineInfo(activeHost, a.engine)} />}
                </button>
              );
            })}
          </>
        )}
      </div>
    </motion.div>
  );
}
