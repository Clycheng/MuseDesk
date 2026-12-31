import { motion } from 'framer-motion';
import { Check, ChevronDown, History, Loader2, Sparkles } from 'lucide-react';
import { APPLE_SPRING, getEngineInfo } from '@/lib/constants';
import { useT } from '@/lib/i18n';
import { AIBadge } from '@/components/AIBadge';
import { AgentAvatar, EnginePill } from '@/components/Avatar';
import type { Agent, EngineKey, Host, MemoryCitation, Thread } from '@/types/musedesk';

export function AgentMessageHeader({
  sender,
  activeHost,
  activeThread,
  eng,
  isSimple,
}: {
  sender: Agent | undefined;
  activeHost: Host;
  activeThread: Thread;
  eng: EngineKey;
  isSimple: boolean;
}) {
  const { pick } = useT();
  return (
    <div className="flex items-center gap-2 text-xs font-medium text-[var(--ink-2)]">
      <AgentAvatar name={sender?.name || 'A'} grad={sender?.grad || 0} size={24} />
      <span className="font-semibold text-[var(--ink)]">{sender?.name || (isSimple ? pick('成员', 'Member') : 'Agent')}</span>
      {isSimple && sender && <AIBadge />}
      {!isSimple && <EnginePill engine={eng} info={getEngineInfo(activeHost, eng)} />}
      {activeThread.type === 'group' && activeThread.lead === sender?.id && (
        <span className="rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold">{pick('组长', 'Lead')}</span>
      )}
    </div>
  );
}

export function AgentMessageCitations({ citations }: { citations: MemoryCitation[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {citations.map((c, cIdx) => (
        <motion.span
          key={`${c.kind}-${c.id}-${cIdx}`}
          initial={{ opacity: 0, scale: 0.88, y: 4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ ...APPLE_SPRING, delay: cIdx * 0.05 }}
          title={c.summary || c.title}
          className={`pill-sheen inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${
            c.kind === 'skill'
              ? 'bg-violet-500/12 text-violet-600 dark:text-violet-300'
              : 'bg-sky-500/12 text-sky-600 dark:text-sky-300'
          }`}
        >
          {c.kind === 'skill' ? <Sparkles size={11} /> : <History size={11} />}
          {c.title}
        </motion.span>
      ))}
    </div>
  );
}

export function AgentMessageLazyStepsPill({
  stepCount,
  loadingSteps,
  onLoadSteps,
}: {
  stepCount: number | undefined;
  loadingSteps: boolean;
  onLoadSteps: () => void;
}) {
  const { pick } = useT();
  return (
    <div className="w-full max-w-[min(620px,85vw)] overflow-hidden rounded-2xl border border-[var(--sep)] bg-[var(--surface-solid)]/85 shadow-2xs backdrop-blur-xl">
      <button
        type="button"
        data-testid="lazy-steps-btn"
        disabled={loadingSteps}
        onClick={onLoadSteps}
        className="flex w-full items-center gap-2 px-3 py-2 text-left transition hover:bg-[var(--fill-2)]/70 disabled:cursor-wait"
      >
        {loadingSteps ? (
          <Loader2 size={13} className="shrink-0 animate-spin text-[var(--accent)]" />
        ) : (
          <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#34c759]/15 text-[#34c759]">
            <Check size={10} strokeWidth={3} />
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--ink)]">
          {loadingSteps
            ? pick(`正在加载 ${stepCount} 个步骤…`, `Loading ${stepCount} steps…`)
            : pick(`已完成 ${stepCount} 个步骤`, `Completed ${stepCount} steps`)}
        </span>
        <ChevronDown size={13} className="shrink-0 text-[var(--ink-3)]" />
      </button>
    </div>
  );
}
