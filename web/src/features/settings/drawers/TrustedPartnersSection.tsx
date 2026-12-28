import { Info, Pencil } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { AgentAvatar, GroupAvatar } from '@/components/Avatar';
import type { Agent, Thread } from '@/types/musedesk';

export function TrustedPartnersReadSection({
  agents,
  isSimple,
  currentPerm,
  activeTrustedThreads,
  onEditPartners,
}: {
  agents: Agent[];
  isSimple: boolean;
  currentPerm: 'auto' | 'ask' | 'readonly';
  activeTrustedThreads: Thread[];
  onEditPartners: () => void;
}) {
  const { pick } = useT();

  return (
    <div data-testid="trusted-partners-view">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-semibold text-[var(--ink-2)]">
          {isSimple
            ? pick('常用协作搭档', 'Trusted Collaboration Partners')
            : pick('跨会话协作 · 常用搭档', 'Cross-Thread Relay · Trusted Partners')}
        </span>
        <button
          type="button"
          onClick={onEditPartners}
          className="inline-flex items-center gap-1 rounded-full bg-[var(--fill)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--ink-2)] transition hover:bg-[var(--fill-strong)] hover:text-[var(--ink)]"
        >
          <Pencil size={11} />
          {pick('编辑', 'Edit')}
        </button>
      </div>
      <div className="space-y-2.5 rounded-2xl bg-[var(--fill-2)] px-4 py-3">
        {currentPerm === 'readonly' && (
          <div className="flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
            <Info size={13} className="mt-0.5 shrink-0" />
            <span>
              {isSimple
                ? pick(
                    '当前成员受限于只读权限，正式转交前仍会先请你确认。',
                    'This member is in read-only mode, so task handoffs still ask for your confirmation.',
                  )
                : pick(
                    '当前处于只读模式：即使设置了常用搭档，发起正式转交（handoff）仍需每次手动确认。',
                    'Read-only mode is active: formal handoffs still ask for confirmation even for trusted partners.',
                  )}
            </span>
          </div>
        )}
        <p className="text-xs leading-relaxed text-[var(--ink-2)]">
          {activeTrustedThreads.length === 0
            ? pick('未设置常用搭档，正式转交前将先请你确认。', 'No trusted partners yet. You will be asked before formal task handoffs.')
            : isSimple
              ? pick(
                  '向以下常用搭档正式转交任务时，无需每次弹窗确认；普通通知默认直接发送。',
                  'Task handoffs to these partners send without asking each time. Regular notices send directly.',
                )
              : pick(
                  '向以下搭档正式转交（handoff）时免确认直接发出；同步通知默认直接发出。',
                  'Formal handoffs to these partners send without asking. Sync notices send directly by default.',
                )}
        </p>
        {activeTrustedThreads.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {activeTrustedThreads.map((pt) => {
              const ptAgent = pt.type === 'dm' ? agents.find((a) => a.id === pt.agentId) : undefined;
              const ptName = pt.type === 'dm' ? ptAgent?.name || pt.name : pt.name;
              return (
                <span
                  key={pt.id}
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--surface-solid)] px-2.5 py-1 text-xs font-medium text-[var(--ink)] ring-1 ring-black/6 dark:ring-white/10"
                >
                  {pt.type === 'group' ? (
                    <GroupAvatar
                      threadId={pt.rawId || pt.id}
                      members={pt.members.map((id) => agents.find((x) => x.id === id)).filter(Boolean) as Agent[]}
                      fallbackName={ptName}
                      size={18}
                    />
                  ) : (
                    <AgentAvatar name={ptName} grad={ptAgent?.grad ?? 0} size={18} />
                  )}
                  <span className="truncate">{ptName}</span>
                  {pt.type === 'group' && (
                    <span className="shrink-0 text-[10.5px] text-[var(--ink-3)]">· {pick('群聊', 'Group')}</span>
                  )}
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
